import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  buildExample,
  exampleForMediaType,
  readFormFields,
  readRequestBody,
} from './example'
import type { ExampleEnv } from './example'
import { parseSpec } from './parse'

const env: ExampleEnv = {
  now: () => new Date('2026-12-19T10:20:30.000Z'),
  uuid: () => '00000000-0000-4000-8000-000000000000',
}
const build = (schema: unknown) => buildExample(schema, env)

describe('buildExample: scalars', () => {
  it('gives each type its empty value', () => {
    expect(build({ type: 'string' })).toBe('')
    expect(build({ type: 'integer' })).toBe(0)
    expect(build({ type: 'number' })).toBe(0)
    expect(build({ type: 'boolean' })).toBe(false)
  })

  it('builds strings from their format', () => {
    expect(build({ type: 'string', format: 'uuid' })).toBe(
      '00000000-0000-4000-8000-000000000000',
    )
    expect(build({ type: 'string', format: 'date-time' })).toBe(
      '2026-12-19T10:20:30.000Z',
    )
    expect(build({ type: 'string', format: 'date' })).toBe('2026-12-19')
    expect(build({ type: 'string', format: 'email' })).toBe('user@example.test')
    expect(build({ type: 'string', format: 'uri' })).toBe('')
  })

  it('takes the first enum value, whatever the type', () => {
    expect(build({ type: 'string', enum: ['ACTIVE', 'LOCKED'] })).toBe('ACTIVE')
    expect(build({ type: 'integer', enum: [3, 4] })).toBe(3)
  })

  it('takes a const', () => {
    expect(build({ const: 'fixed' })).toBe('fixed')
  })

  it('reads the first type of a 3.1 type list, skipping null', () => {
    expect(build({ type: ['null', 'string'], format: 'email' })).toBe(
      'user@example.test',
    )
  })
})

describe('buildExample: structures', () => {
  it('builds required and optional properties', () => {
    expect(
      build({
        type: 'object',
        required: ['name'],
        properties: {
          name: { type: 'string' },
          age: { type: 'integer' },
          tags: { type: 'array', items: { type: 'string' } },
        },
      }),
    ).toEqual({ name: '', age: 0, tags: [''] })
  })

  it('builds arrays with exactly one example item', () => {
    expect(
      build({
        type: 'array',
        items: {
          type: 'object',
          properties: { id: { type: 'string', format: 'uuid' } },
        },
      }),
    ).toEqual([{ id: '00000000-0000-4000-8000-000000000000' }])
  })

  it('builds nested objects', () => {
    expect(
      build({
        type: 'object',
        properties: {
          owner: {
            type: 'object',
            properties: { email: { type: 'string', format: 'email' } },
          },
        },
      }),
    ).toEqual({
      owner: { email: 'user@example.test' },
    })
  })

  it('merges allOf into one object', () => {
    expect(
      build({
        allOf: [
          { type: 'object', properties: { a: { type: 'string' } } },
          { type: 'object', properties: { b: { type: 'integer' } } },
        ],
      }),
    ).toEqual({ a: '', b: 0 })
  })

  it('uses the first alternative of oneOf / anyOf', () => {
    expect(build({ oneOf: [{ type: 'integer' }, { type: 'string' }] })).toBe(0)
    expect(build({ anyOf: [{ type: 'boolean' }, { type: 'string' }] })).toBe(
      false,
    )
  })

  it('gives {} for an object without properties and null for a schema with no type', () => {
    expect(build({ type: 'object' })).toEqual({})
    expect(build({})).toBeNull()
    expect(build(undefined)).toBeNull()
    expect(build(true)).toBeNull()
  })

  it('stops at a schema that contains itself', () => {
    const node: Record<string, unknown> = {
      type: 'object',
      required: ['parent'],
      properties: { name: { type: 'string' } },
    }
    ;(node.properties as Record<string, unknown>).children = {
      type: 'array',
      items: node,
    }
    ;(node.properties as Record<string, unknown>).parent = node
    ;(node.properties as Record<string, unknown>).next = node

    const value = build(node) as Record<string, unknown>

    expect(value.name).toBe('')
    expect(value.children).toEqual([])
    expect(value.parent).toBeNull()
    expect('next' in value).toBe(false)
  })
})

describe('examples written in the spec win over built ones', () => {
  it('uses a schema example or the first of its examples', () => {
    expect(build({ type: 'string', example: 'given' })).toBe('given')
    expect(build({ type: 'string', examples: ['first', 'second'] })).toBe(
      'first',
    )
  })

  it('uses a media type example, then its first named example, before the schema', () => {
    const schema = { type: 'object', properties: { x: { type: 'string' } } }
    expect(
      exampleForMediaType({ example: { x: 'media' }, schema }, env),
    ).toEqual({ x: 'media' })
    expect(
      exampleForMediaType(
        { examples: { a: { value: { x: 'named' } } }, schema },
        env,
      ),
    ).toEqual({ x: 'named' })
    expect(exampleForMediaType({ schema }, env)).toEqual({ x: '' })
  })
})

describe('readRequestBody', () => {
  it('prefers application/json', () => {
    const body = readRequestBody({
      content: { 'text/plain': {}, 'application/json': { schema: {} } },
    })
    expect(body).toMatchObject({
      contentType: 'application/json',
      isJson: true,
    })
  })

  it('accepts other JSON types such as problem+json', () => {
    expect(
      readRequestBody({ content: { 'application/merge-patch+json': {} } }),
    ).toMatchObject({
      contentType: 'application/merge-patch+json',
      isJson: true,
    })
  })

  it('falls back to the first content type, flagged as not JSON', () => {
    expect(
      readRequestBody({ content: { 'multipart/form-data': {} } }),
    ).toMatchObject({
      contentType: 'multipart/form-data',
      isJson: false,
    })
  })

  it('is null without a body', () => {
    expect(readRequestBody(null)).toBeNull()
    expect(readRequestBody({ content: {} })).toBeNull()
  })
})

describe('on the real auth-service spec', () => {
  const load = () =>
    parseSpec(
      readFileSync('src/test/fixtures/auth-service.openapi.json', 'utf8'),
    )

  it('builds the login body with an email and a password field', async () => {
    const spec = await load()
    const login = spec.operations.find((o) => o.operationId === 'login')!
    const body = readRequestBody(login.requestBody)!

    expect(body.isJson).toBe(true)
    expect(exampleForMediaType(body.media, env)).toEqual({
      email: 'user@example.test',
      rawPassword: '',
    })
  })

  it('builds a serialisable example for every operation that has a JSON body', async () => {
    const spec = await load()
    const withBody = spec.operations.filter(
      (o) => readRequestBody(o.requestBody)?.isJson,
    )

    expect(withBody.length).toBeGreaterThan(10)
    for (const operation of withBody) {
      const example = exampleForMediaType(
        readRequestBody(operation.requestBody)!.media,
        env,
      )
      expect(() => JSON.stringify(example), operation.key).not.toThrow()
      expect(example, operation.key).not.toBeNull()
    }
  })
})

describe('readFormFields', () => {
  const media = (properties: Record<string, unknown>, extra = {}) => ({
    schema: { type: 'object', required: ['a'], properties },
    ...extra,
  })

  it('tells files from text, and marks the required ones', () => {
    const fields = readFormFields(
      media({
        a: { type: 'string', format: 'binary' },
        b: { type: 'string' },
        c: { type: 'string', format: 'byte' },
        d: { type: 'string', contentMediaType: 'image/png' },
      }),
      env,
    )
    expect(fields.map((f) => [f.name, f.file, f.required])).toEqual([
      ['a', true, true],
      ['b', false, false],
      ['c', false, false],
      ['d', true, false],
    ])
  })

  it('knows an array of files, and an object part that is sent as JSON', () => {
    const [files, part] = readFormFields(
      media({
        files: { type: 'array', items: { type: 'string', format: 'binary' } },
        part: { type: 'object', properties: { n: { type: 'integer' } } },
      }),
      env,
    )
    expect(files).toMatchObject({ file: true, multiple: true, contentType: '' })
    expect(part).toMatchObject({
      file: false,
      contentType: 'application/json',
      example: '{"n":0}',
    })
  })

  it('takes the content type from encoding, and reads allOf', () => {
    const fields = readFormFields(
      {
        schema: {
          allOf: [
            { properties: { a: { type: 'string', format: 'binary' } } },
            { properties: { b: { type: 'string' } } },
          ],
        },
        encoding: { a: { contentType: 'image/png' } },
      },
      env,
    )
    expect(fields.map((f) => [f.name, f.contentType])).toEqual([
      ['a', 'image/png'],
      ['b', ''],
    ])
  })

  it('is empty when there is no object schema', () => {
    expect(readFormFields(undefined)).toEqual([])
    expect(readFormFields({ schema: { type: 'string' } })).toEqual([])
  })
})
