// Typed wrappers around invoke(). The shapes mirror src-tauri/src/http.rs (camelCase on the wire).
import { invoke } from '@tauri-apps/api/core'

export type Header = [name: string, value: string]

/** One part of a multipart/form-data body. A file part names a path the user picked with pickUploadFiles(). */
export type HttpPart =
  | { kind: 'text'; name: string; value: string; contentType?: string }
  | {
      kind: 'file'
      name: string
      path: string
      fileName?: string
      contentType?: string
    }

export interface HttpRequest {
  method: string
  url: string
  headers?: Header[]
  body?: string | null
  /** Instead of `body`: Rust builds the multipart body, with the boundary and the file contents. */
  multipart?: HttpPart[] | null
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

/** Opens the save dialog (in Rust) and writes the bytes there. Returns the path, or null if cancelled. */
export function saveBody(
  fileName: string,
  bodyBase64: string,
): Promise<string | null> {
  return invoke<string | null>('save_body', { fileName, bodyBase64 })
}

export interface PickedFile {
  /** Opaque to the page: only a path that came from here can be sent. */
  path: string
  name: string
  size: number
}

/** Opens the file dialog (in Rust) and allows the chosen files to be sent. Empty when cancelled. */
export function pickUploadFiles(): Promise<PickedFile[]> {
  return invoke<PickedFile[]>('upload_pick')
}

/**
 * Secrets that must outlive the app (a refresh token, a pasted API key, a basic-auth password) live in the OS
 * keychain (src-tauri/src/tokens.rs), one entry per auth profile; access tokens never leave memory.
 */
export interface TokenApi {
  get: (env: string, profile: string) => Promise<string | null>
  set: (env: string, profile: string, secret: string) => Promise<void>
  clear: (env: string, profile: string) => Promise<void>
}

export const keychainTokens: TokenApi = {
  get: (env, profile) => invoke<string | null>('tokens_get', { env, profile }),
  set: (env, profile, secret) =>
    invoke<void>('tokens_set', { env, profile, secret }),
  clear: (env, profile) => invoke<void>('tokens_clear', { env, profile }),
}

export interface WorkspaceInfo {
  path: string
  isDefault: boolean
}

export interface SavedFile {
  /** Relative to the workspace, with `/`: `saved/product/create.opi.yaml`. */
  path: string
  content: string
}

/** The workspace folder with the saved requests, and the files Opi keeps in app data (src-tauri/src/workspace.rs). */
export interface WorkspaceApi {
  info: () => Promise<WorkspaceInfo>
  /** Opens the folder dialog; null when cancelled. */
  choose: () => Promise<WorkspaceInfo | null>
  reset: () => Promise<WorkspaceInfo>
  list: () => Promise<SavedFile[]>
  write: (path: string, content: string) => Promise<void>
  remove: (path: string) => Promise<void>
}

export const tauriWorkspace: WorkspaceApi = {
  info: () => invoke<WorkspaceInfo>('workspace_info'),
  choose: () => invoke<WorkspaceInfo | null>('workspace_choose'),
  reset: () => invoke<WorkspaceInfo>('workspace_reset'),
  list: () => invoke<SavedFile[]>('saved_list'),
  write: (path, content) => invoke<void>('saved_write', { path, content }),
  remove: (path) => invoke<void>('saved_delete', { path }),
}

export interface AppDataFile {
  read: () => Promise<string | null>
  write: (content: string) => Promise<void>
}

export function appDataFile(
  name: 'history.json' | 'environments.json',
): AppDataFile {
  return {
    read: () => invoke<string | null>('app_data_read', { name }),
    write: (content) => invoke<void>('app_data_write', { name, content }),
  }
}
