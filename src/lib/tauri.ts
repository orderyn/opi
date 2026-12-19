// Typed wrappers around invoke(). The shapes mirror src-tauri/src/http.rs (camelCase on the wire).
import { invoke } from '@tauri-apps/api/core'

export type Header = [name: string, value: string]

export interface HttpRequest {
  method: string
  url: string
  headers?: Header[]
  body?: string | null
  /** Defaults to 30 000 on the Rust side. */
  timeoutMs?: number
}

export interface HttpResponse {
  status: number
  headers: Header[]
  /** Text, or base64 when `bodyIsBase64` is true. */
  body: string
  bodyIsBase64: boolean
  durationMs: number
  sizeBytes: number
}

export type HttpErrorKind =
  'connect' | 'timeout' | 'tls' | 'invalid_url' | 'other'

export interface HttpError {
  kind: HttpErrorKind
  message: string
}

export type SendFn = (request: HttpRequest) => Promise<HttpResponse>

export function isHttpError(value: unknown): value is HttpError {
  return (
    typeof value === 'object' &&
    value !== null &&
    'kind' in value &&
    'message' in value
  )
}

/** Every HTTP call to a service goes through here, never through fetch() in the WebView. */
export const httpSend: SendFn = (request) =>
  invoke<HttpResponse>('http_send', { request })

const KIND_LABEL: Record<HttpErrorKind, string> = {
  connect: 'Service offline',
  timeout: 'Timed out',
  tls: 'Certificate problem',
  invalid_url: 'Invalid URL',
  other: 'Request failed',
}

/** One line for the UI: what kind of failure it was, then the detail from Rust. */
export function describeError(error: unknown): string {
  if (isHttpError(error)) {
    return `${KIND_LABEL[error.kind]}: ${error.message}`
  }
  // invoke() throws a plain error when the page runs in a normal browser (bun run dev)
  return `Not running inside Opi: ${error instanceof Error ? error.message : String(error)}`
}
