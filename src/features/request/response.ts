import type { Header, HttpResponse } from '#/lib/tauri'

export function headerValue(
  headers: Header[],
  name: string,
): string | undefined {
  const wanted = name.toLowerCase()
  return headers.find(([n]) => n.toLowerCase() === wanted)?.[1]
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export type StatusTone = 'success' | 'info' | 'warning' | 'danger'

export function statusTone(status: number): StatusTone {
  if (status >= 500) return 'danger'
  if (status >= 400) return 'warning'
  if (status >= 300) return 'info'
  return 'success'
}

/**
 * Re-indents JSON text without parsing the values, so a 64-bit id stays exact and keys stay in
 * the order the server sent them. Throws when the text is not valid JSON.
 */
export function prettyJson(text: string): string {
  JSON.parse(text) // validates; the result is not used

  let out = ''
  let depth = 0
  let inString = false
  const indent = () => '\n' + '  '.repeat(depth)

  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (inString) {
      out += c
      if (c === '\\') out += text[++i]
      else if (c === '"') inString = false
      continue
    }
    if (c === '"') {
      inString = true
      out += c
    } else if (c === '{' || c === '[') {
      // an empty object or array stays on one line
      const close = c === '{' ? '}' : ']'
      const next = text.slice(i + 1).search(/\S/)
      if (next !== -1 && text[i + 1 + next] === close) {
        out += c + close
        i += 1 + next
      } else {
        depth++
        out += c + indent()
      }
    } else if (c === '}' || c === ']') {
      depth--
      out += indent() + c
    } else if (c === ',') {
      out += c + indent()
    } else if (c === ':') {
      out += ': '
    } else if (!/\s/.test(c)) {
      out += c
    }
  }
  return out
}

export type DecodedBody =
  | { kind: 'json'; text: string }
  | { kind: 'text'; text: string }
  | { kind: 'binary' }

/** What the response view shows: pretty JSON, plain text, or "binary, save it to a file". */
export function decodeBody(response: HttpResponse): DecodedBody {
  if (response.bodyIsBase64) return { kind: 'binary' }
  const contentType = headerValue(response.headers, 'content-type') ?? ''
  const looksJson =
    contentType.toLowerCase().includes('json') ||
    (contentType === '' && /^\s*[{[]/.test(response.body))
  if (looksJson) {
    try {
      return { kind: 'json', text: prettyJson(response.body) }
    } catch {
      // labelled JSON but not valid: show it as it came
    }
  }
  return { kind: 'text', text: response.body }
}

/** An RFC 9457 problem answer (`application/problem+json`), plus the usual extension fields. */
export interface Problem {
  status: number
  type: string | undefined
  title: string | undefined
  detail: string | undefined
  /** A machine-readable code, when the service sends one (`code`, `error_code`, `errorCode`). */
  code: string | undefined
  /** Field or message pairs from `errors` (an object, or a list of objects or strings). */
  errors: [string, string][] | undefined
  requestId: string | undefined
}

function stringOrUndefined(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

const firstString = (p: Record<string, unknown>, names: string[]) =>
  names.map((n) => stringOrUndefined(p[n])).find((v) => v !== undefined)

function readFieldErrors(value: unknown): [string, string][] | undefined {
  if (Array.isArray(value)) {
    const pairs = value.map((item, i): [string, string] => {
      if (typeof item === 'object' && item !== null) {
        const o = item as Record<string, unknown>
        const field =
          firstString(o, ['field', 'name', 'pointer', 'path']) ?? `#${i + 1}`
        const message =
          firstString(o, ['message', 'detail', 'defaultMessage', 'reason']) ??
          JSON.stringify(item)
        return [field, message]
      }
      return [`#${i + 1}`, String(item)]
    })
    return pairs.length > 0 ? pairs : undefined
  }
  if (typeof value === 'object' && value !== null) {
    const pairs = Object.entries(value).map(([k, v]): [string, string] => [
      k,
      typeof v === 'string' ? v : JSON.stringify(v),
    ])
    return pairs.length > 0 ? pairs : undefined
  }
  return undefined
}

/**
 * A problem answer: a JSON object with a numeric `status` and at least one of `type`, `title`, `detail`
 * or a code. Services that only follow the shape loosely still get their banner.
 */
export function readProblem(body: DecodedBody): Problem | null {
  if (body.kind !== 'json') return null
  let parsed: unknown
  try {
    parsed = JSON.parse(body.text)
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null) return null
  const p = parsed as Record<string, unknown>
  if (typeof p.status !== 'number') return null

  const type = stringOrUndefined(p.type)
  const title = stringOrUndefined(p.title)
  const detail = stringOrUndefined(p.detail)
  const code = firstString(p, ['code', 'error_code', 'errorCode'])
  if (!type && !title && !detail && !code) return null

  return {
    status: p.status,
    type,
    title,
    detail,
    code,
    errors: readFieldErrors(p.errors),
    requestId: firstString(p, [
      'requestId',
      'request_id',
      'traceId',
      'trace_id',
    ]),
  }
}

/** A name for "Save to file": the server's, else the last path segment, else a generic one. */
export function suggestedFileName(response: HttpResponse, url: string): string {
  const disposition = headerValue(response.headers, 'content-disposition') ?? ''
  const fromHeader = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(
    disposition,
  )?.[1]
  if (fromHeader) return decodeURIComponent(fromHeader.trim())
  try {
    const last = new URL(url).pathname.split('/').filter(Boolean).pop()
    if (last) return last
  } catch {
    // not a URL: fall through
  }
  return 'response.bin'
}

const STATUS_TEXT: Record<number, string> = {
  200: 'OK',
  201: 'Created',
  202: 'Accepted',
  204: 'No Content',
  301: 'Moved Permanently',
  302: 'Found',
  304: 'Not Modified',
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  405: 'Method Not Allowed',
  409: 'Conflict',
  415: 'Unsupported Media Type',
  422: 'Unprocessable Content',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
  502: 'Bad Gateway',
  503: 'Service Unavailable',
  504: 'Gateway Timeout',
}

/** The reason phrase for a status code; HTTP/2 does not send one, so it is looked up. */
export function statusText(status: number): string {
  return STATUS_TEXT[status] ?? ''
}
