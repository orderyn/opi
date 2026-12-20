type Json = Record<string, unknown>

function isObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** What "now" and "a random id" are; replaced in tests so the output is predictable. */
export interface ExampleEnv {
  now: () => Date
  uuid: () => string
}

const defaultEnv: ExampleEnv = {
  now: () => new Date(),
  uuid: () => crypto.randomUUID(),
}

// Marks "this schema is already being built higher up": a schema that contains itself.
const CYCLE = Symbol('cycle')

/** Builds a request body value from a dereferenced JSON schema (DESIGN.md 4.3). */
export function buildExample(
  schema: unknown,
  env: ExampleEnv = defaultEnv,
): unknown {
  const value = build(schema, env, [])
  return value === CYCLE ? null : value
}

function build(schema: unknown, env: ExampleEnv, ancestors: Json[]): unknown {
  if (!isObject(schema)) return null
  if (ancestors.includes(schema)) return CYCLE

  if ('example' in schema) return schema.example
  if (Array.isArray(schema.examples) && schema.examples.length > 0) {
    return schema.examples[0]
  }
  if ('const' in schema) return schema.const
  if (Array.isArray(schema.enum) && schema.enum.length > 0) {
    return schema.enum[0]
  }

  const inner = [...ancestors, schema]

  if (Array.isArray(schema.allOf)) {
    return build(mergeAllOf(schema), env, inner)
  }
  const alternatives = schema.oneOf ?? schema.anyOf
  if (Array.isArray(alternatives) && alternatives.length > 0) {
    return build(alternatives[0], env, inner)
  }

  switch (typeOf(schema)) {
    case 'object':
      return buildObject(schema, env, inner)
    case 'array': {
      const item = build(schema.items, env, inner)
      return item === CYCLE ? [] : [item]
    }
    case 'string':
      return buildString(schema, env)
    case 'integer':
    case 'number':
      return 0
    case 'boolean':
      return false
    default:
      return null
  }
}

/** `type` can be a list in OpenAPI 3.1 (`["string", "null"]`): take the first real one. */
function typeOf(schema: Json): string | undefined {
  const type = Array.isArray(schema.type)
    ? schema.type.find((t) => t !== 'null')
    : schema.type
  if (typeof type === 'string') return type
  if (isObject(schema.properties)) return 'object'
  if (schema.items !== undefined) return 'array'
  return undefined
}

/** Required and optional properties alike: the user deletes what they do not need. */
function buildObject(schema: Json, env: ExampleEnv, ancestors: Json[]): Json {
  const properties = isObject(schema.properties) ? schema.properties : {}
  const required = new Set(
    Array.isArray(schema.required) ? (schema.required as string[]) : [],
  )
  const result: Json = {}
  for (const [name, propertySchema] of Object.entries(properties)) {
    const value = build(propertySchema, env, ancestors)
    if (value === CYCLE) {
      // a self-reference: keep a required one as null, drop an optional one
      if (required.has(name)) result[name] = null
      continue
    }
    result[name] = value
  }
  return result
}

function buildString(schema: Json, env: ExampleEnv): string {
  switch (schema.format) {
    case 'uuid':
      return env.uuid()
    case 'date-time':
      return env.now().toISOString()
    case 'date':
      return env.now().toISOString().slice(0, 10)
    case 'email':
      return 'user@example.test'
    default:
      return ''
  }
}

function mergeAllOf(schema: Json): Json {
  const { allOf, ...rest } = schema
  const merged: Json = { ...rest }
  const properties: Json = isObject(rest.properties)
    ? { ...rest.properties }
    : {}
  const required: unknown[] = Array.isArray(rest.required)
    ? [...rest.required]
    : []

  for (const part of allOf as unknown[]) {
    if (!isObject(part)) continue
    if (isObject(part.properties)) Object.assign(properties, part.properties)
    if (Array.isArray(part.required)) required.push(...part.required)
    merged.type ??= part.type
    for (const key of [
      'enum',
      'example',
      'examples',
      'items',
      'format',
    ] as const) {
      if (part[key] !== undefined) merged[key] ??= part[key]
    }
  }
  if (Object.keys(properties).length > 0) merged.properties = properties
  if (required.length > 0) merged.required = required
  return merged
}

/** The example of one media type object: its own example(s) first, then the schema's, then built. */
export function exampleForMediaType(
  media: unknown,
  env: ExampleEnv = defaultEnv,
): unknown {
  if (!isObject(media)) return null
  if ('example' in media) return media.example
  if (isObject(media.examples)) {
    const first = Object.values(media.examples)[0]
    if (isObject(first) && 'value' in first) return first.value
  }
  return buildExample(media.schema, env)
}

export interface RequestBodyInfo {
  contentType: string
  media: unknown
  isJson: boolean
}

/** The JSON content of a request body if it has any, else its first content type. */
export function readRequestBody(requestBody: unknown): RequestBodyInfo | null {
  if (!isObject(requestBody) || !isObject(requestBody.content)) return null
  const entries = Object.entries(requestBody.content)
  if (entries.length === 0) return null

  const json =
    entries.find(([type]) => type === 'application/json') ??
    entries.find(([type]) => type.includes('json'))
  const [contentType, media] = json ?? entries[0]
  return { contentType, media, isJson: json !== undefined }
}

export interface FormFieldSpec {
  name: string
  required: boolean
  /** A file upload (`format: binary`, or a `contentMediaType` in OpenAPI 3.1). */
  file: boolean
  /** An array of files: the same field name can be sent more than once. */
  multiple: boolean
  /** The content type of this part: from the spec's `encoding`, else `application/json` for an object. */
  contentType: string
  /** What goes into the field when it is created: an example for an object, else empty. */
  example: string
}

function isFileSchema(schema: unknown): boolean {
  return (
    isObject(schema) &&
    (schema.format === 'binary' || typeof schema.contentMediaType === 'string')
  )
}

function isStructured(schema: unknown): boolean {
  return (
    isObject(schema) &&
    (typeOf(schema) === 'object' || Array.isArray(schema.allOf))
  )
}

/** The fields of a form body (`multipart/form-data` or `application/x-www-form-urlencoded`) from its schema. */
export function readFormFields(
  media: unknown,
  env: ExampleEnv = defaultEnv,
): FormFieldSpec[] {
  if (!isObject(media) || !isObject(media.schema)) return []
  const schema = Array.isArray(media.schema.allOf)
    ? mergeAllOf(media.schema)
    : media.schema
  if (!isObject(schema.properties)) return []
  const required = new Set(
    Array.isArray(schema.required) ? (schema.required as string[]) : [],
  )
  const encoding = isObject(media.encoding) ? media.encoding : {}

  return Object.entries(schema.properties).map(([name, property]) => {
    const items = isObject(property) ? property.items : undefined
    const multiple = typeOf(isObject(property) ? property : {}) === 'array'
    const file = isFileSchema(property) || (multiple && isFileSchema(items))
    const structured =
      isStructured(property) || (multiple && !file && isStructured(items))
    const declared = isObject(encoding[name])
      ? encoding[name].contentType
      : undefined
    return {
      name,
      required: required.has(name),
      file,
      multiple: multiple && file,
      contentType:
        typeof declared === 'string'
          ? declared
          : structured
            ? 'application/json'
            : '',
      example: structured ? JSON.stringify(buildExample(property, env)) : '',
    }
  })
}
