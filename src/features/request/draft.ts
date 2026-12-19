import { joinUrl } from '#/features/environments/model'
import { exampleForMediaType, readRequestBody } from '#/lib/openapi/example'
import type { ParsedOperation } from '#/lib/openapi/types'
import type { HttpRequest } from '#/lib/tauri'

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

/** What the user has typed for one operation. Kept per operation while Opi is open. */
export interface RequestDraft {
  path: Record<string, string>
  query: Record<string, string>
  header: Record<string, string>
  extraQuery: ExtraRow[]
  extraHeaders: ExtraRow[]
  body: string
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

  const sendsBody =
    !NO_BODY_METHODS.has(operation.method) && draft.body.trim() !== ''
  if (sendsBody && !has('content-type')) {
    const contentType =
      readRequestBody(operation.requestBody)?.contentType ?? 'application/json'
    headers.push(['content-type', contentType])
  }

  return {
    method: operation.method,
    url: buildUrl(baseUrl, operation, draft),
    headers,
    body: sendsBody ? draft.body : null,
  }
}
