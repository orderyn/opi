import { joinUrl } from '#/features/environments/model'
import {
  exampleForMediaType,
  readFormFields,
  readRequestBody,
} from '#/lib/openapi/example'
import type { ParsedOperation } from '#/lib/openapi/types'
import type { HttpPart, HttpRequest } from '#/lib/tauri'

/** The id of an auth profile of the environment, or `none`. */
export type AuthChoice = string
export const NO_AUTH = 'none'
export type ParamLocation = 'path' | 'query' | 'header'

export interface ParamSpec {
  name: string
  location: ParamLocation
  required: boolean
  type: string
  description: string
}

export interface ExtraRow {
  id: string
  name: string
  value: string
}

/** One field of a form body (multipart/form-data or application/x-www-form-urlencoded). */
export interface FormRow {
  id: string
  name: string
  kind: 'text' | 'file'
  /** The text of a text field. */
  value: string
  /** The name of the chosen file, shown in the editor and kept in saved requests. */
  fileName: string
  /** The path the user picked in this session; empty until then, and again after a restart. */
  path: string
  /** Bytes of the chosen file, 0 when not known. */
  size: number
  /** The content type of this part; empty means the default. */
  contentType: string
}

export function newFormRow(partial: Partial<FormRow> = {}): FormRow {
  return {
    id: crypto.randomUUID(),
    name: '',
    kind: 'text',
    value: '',
    fileName: '',
    path: '',
    size: 0,
    contentType: '',
    ...partial,
  }
}

/** What the user has typed for one operation. Kept per operation while Opi is open. */
export interface RequestDraft {
  path: Record<string, string>
  query: Record<string, string>
  header: Record<string, string>
  extraQuery: ExtraRow[]
  extraHeaders: ExtraRow[]
  body: string
  /** The fields of a form body; empty for JSON and other raw bodies. */
  form: FormRow[]
  auth: AuthChoice
}

const NO_BODY_METHODS = new Set(['GET', 'HEAD'])

function asObject(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)
    : {}
}

/** Path, query and header parameters of the spec (cookie parameters are not supported). */
export function readParams(operation: ParsedOperation): ParamSpec[] {
  const params: ParamSpec[] = []
  for (const raw of operation.parameters) {
    const p = asObject(raw)
    const location = p.in
    if (location !== 'path' && location !== 'query' && location !== 'header') {
      continue
    }
    const schema = asObject(p.schema)
    const type = typeof schema.type === 'string' ? schema.type : 'any'
    params.push({
      name: String(p.name ?? ''),
      location,
      required: p.required === true || location === 'path',
      type:
        typeof schema.format === 'string' ? `${type} (${schema.format})` : type,
      description: typeof p.description === 'string' ? p.description : '',
    })
  }
  return params
}

/** The example body as editable text, or '' when the operation has no body. */
export function exampleBodyText(operation: ParsedOperation): string {
  const body = readRequestBody(operation.requestBody)
  if (!body?.isJson) return ''
  return JSON.stringify(exampleForMediaType(body.media), null, 2)
}

/** How the body of an operation is edited: as text, or as form fields. JSON wins when the spec offers both. */
export type BodyMode = 'text' | 'multipart' | 'urlencoded'

export function bodyMode(operation: ParsedOperation): BodyMode {
  const body = readRequestBody(operation.requestBody)
  if (!body || body.isJson) return 'text'
  const type = body.contentType.toLowerCase()
  if (type.startsWith('multipart/form-data')) return 'multipart'
  if (type.startsWith('application/x-www-form-urlencoded')) return 'urlencoded'
  return 'text'
}

/** The fields of the spec as rows, ready to fill in. */
export function exampleFormRows(operation: ParsedOperation): FormRow[] {
  if (bodyMode(operation) === 'text') return []
  const media = readRequestBody(operation.requestBody)?.media
  return readFormFields(media).map((field) =>
    newFormRow({
      name: field.name,
      kind: field.file ? 'file' : 'text',
      value: field.example,
      contentType: field.contentType,
    }),
  )
}

/** A draft from an older Opi (history.json) or from a file: fills in what it does not have. */
export function normalizeDraft(raw: Partial<RequestDraft>): RequestDraft {
  return {
    path: raw.path ?? {},
    query: raw.query ?? {},
    header: raw.header ?? {},
    extraQuery: raw.extraQuery ?? [],
    extraHeaders: raw.extraHeaders ?? [],
    body: raw.body ?? '',
    form: Array.isArray(raw.form) ? raw.form.map((row) => newFormRow(row)) : [],
    auth: raw.auth ?? NO_AUTH,
  }
}

export function createDraft(
  operation: ParsedOperation,
  auth: AuthChoice = NO_AUTH,
): RequestDraft {
  return {
    path: {},
    query: {},
    header: {},
    extraQuery: [],
    extraHeaders: [],
    body: exampleBodyText(operation),
    form: exampleFormRows(operation),
    auth,
  }
}

/** Parameters the spec requires that are still empty, e.g. ["path:roleId"]. They are highlighted, not blocking. */
export function missingRequired(
  operation: ParsedOperation,
  draft: RequestDraft,
): string[] {
  return readParams(operation)
    .filter((p) => p.required && !(draft[p.location][p.name] ?? '').trim())
    .map((p) => `${p.location}:${p.name}`)
}

const enc = encodeURIComponent

export function buildUrl(
  baseUrl: string,
  operation: ParsedOperation,
  draft: RequestDraft,
): string {
  // an empty path parameter stays as {name}, so the URL shows what is missing
  const path = operation.path.replace(/\{([^}]+)\}/g, (whole, name: string) => {
    const value = (draft.path[name] ?? '').trim()
    return value ? enc(value) : whole
  })

  const pairs: string[] = []
  for (const p of readParams(operation)) {
    if (p.location !== 'query') continue
    const value = draft.query[p.name] ?? ''
    if (value !== '' || p.required) pairs.push(`${enc(p.name)}=${enc(value)}`)
  }
  for (const row of draft.extraQuery) {
    if (row.name.trim()) pairs.push(`${enc(row.name.trim())}=${enc(row.value)}`)
  }

  const url = joinUrl(baseUrl, path)
  return pairs.length > 0 ? `${url}?${pairs.join('&')}` : url
}

export interface BuildRequestInput {
  baseUrl: string
  operation: ParsedOperation
  draft: RequestDraft
  /** The header of the chosen auth profile, if it has a credential. */
  authorization?: { name: string; value: string }
}

export function buildRequest({
  baseUrl,
  operation,
  draft,
  authorization,
}: BuildRequestInput): HttpRequest {
  const headers: [string, string][] = []
  const has = (name: string) =>
    headers.some(([n]) => n.toLowerCase() === name.toLowerCase())

  for (const p of readParams(operation)) {
    const value = (draft.header[p.name] ?? '').trim()
    if (p.location === 'header' && value) headers.push([p.name, value])
  }
  for (const row of draft.extraHeaders) {
    if (row.name.trim()) headers.push([row.name.trim(), row.value])
  }

  if (authorization && draft.auth !== NO_AUTH && !has(authorization.name)) {
    headers.push([authorization.name, authorization.value])
  }

  const mode = bodyMode(operation)
  const canSend = !NO_BODY_METHODS.has(operation.method)
  const url = buildUrl(baseUrl, operation, draft)

  if (mode === 'multipart') {
    const parts = formParts(draft.form)
    return {
      method: operation.method,
      url,
      headers,
      body: null,
      multipart: canSend && parts.length > 0 ? parts : null,
    }
  }
  if (mode === 'urlencoded') {
    const pairs = draft.form
      .filter((row) => row.name.trim() && row.value !== '')
      .map((row): [string, string] => [row.name.trim(), row.value])
    const sendsForm = canSend && pairs.length > 0
    if (sendsForm && !has('content-type')) {
      headers.push(['content-type', 'application/x-www-form-urlencoded'])
    }
    return {
      method: operation.method,
      url,
      headers,
      body: sendsForm ? new URLSearchParams(pairs).toString() : null,
    }
  }

  const sendsBody = canSend && draft.body.trim() !== ''
  if (sendsBody && !has('content-type')) {
    const contentType =
      readRequestBody(operation.requestBody)?.contentType ?? 'application/json'
    headers.push(['content-type', contentType])
  }

  return {
    method: operation.method,
    url,
    headers,
    body: sendsBody ? draft.body : null,
  }
}

/** The parts to send: text fields that are not empty, and files that were chosen in this session. */
export function formParts(rows: FormRow[]): HttpPart[] {
  const parts: HttpPart[] = []
  for (const row of rows) {
    const name = row.name.trim()
    if (!name) continue
    const contentType = row.contentType.trim() || undefined
    if (row.kind === 'file') {
      if (row.path) {
        parts.push({
          kind: 'file',
          name,
          path: row.path,
          fileName: row.fileName || undefined,
          contentType,
        })
      }
    } else if (row.value !== '') {
      parts.push({ kind: 'text', name, value: row.value, contentType })
    }
  }
  return parts
}

/** Files that a saved request or the history remembers by name but that must be chosen again. */
export function filesToChoose(draft: RequestDraft): FormRow[] {
  return draft.form.filter(
    (row) => row.kind === 'file' && row.fileName && !row.path,
  )
}
