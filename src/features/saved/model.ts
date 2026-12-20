import YAML from 'yaml'
import { NO_AUTH, createDraft, newFormRow } from '#/features/request/draft'
import type {
  AuthChoice,
  ExtraRow,
  FormRow,
  RequestDraft,
} from '#/features/request/draft'
import type { ParsedOperation } from '#/lib/openapi/types'

export interface SavedOperation {
  operationId?: string
  method: string
  path: string
}

export interface SavedRow {
  name: string
  value: string
}

/** A field of a form body. A file is remembered by its name only: the path is the machine's, and the file is chosen again. */
export interface SavedFormRow {
  name: string
  kind: 'text' | 'file'
  /** The text of a text field. */
  value: string
  /** The name of the file of a file field. */
  fileName: string
  contentType: string
}

/** The content of one `*.opi.yaml` file (DESIGN.md 4.5). Never holds a token or a password. */
export interface SavedRequest {
  name: string
  service: string
  operation: SavedOperation
  auth: AuthChoice
  params: {
    path: Record<string, string>
    query: Record<string, string>
    headers: Record<string, string>
  }
  /** Query parameters and headers that are not in the spec. */
  extra: { query: SavedRow[]; headers: SavedRow[] }
  body: string
  form: SavedFormRow[]
}

function savedFormRows(rows: FormRow[]): SavedFormRow[] {
  return rows
    .filter((r) => r.name.trim())
    .map((r) => ({
      name: r.name.trim(),
      kind: r.kind,
      value: r.kind === 'text' ? r.value : '',
      fileName: r.kind === 'file' ? r.fileName : '',
      contentType: r.contentType,
    }))
}

export function savedFromDraft(
  name: string,
  serviceId: string,
  operation: ParsedOperation,
  draft: RequestDraft,
): SavedRequest {
  const rows = (list: ExtraRow[]) =>
    list
      .filter((r) => r.name.trim())
      .map((r) => ({ name: r.name.trim(), value: r.value }))
  return {
    name,
    service: serviceId,
    operation: {
      operationId: operation.operationId,
      method: operation.method,
      path: operation.path,
    },
    auth: draft.auth,
    params: { path: draft.path, query: draft.query, headers: draft.header },
    extra: { query: rows(draft.extraQuery), headers: rows(draft.extraHeaders) },
    body: draft.body,
    form: savedFormRows(draft.form),
  }
}

/** The editor state for a saved request: the example body is replaced by the saved one. */
export function draftFromSaved(
  saved: SavedRequest,
  operation: ParsedOperation,
): RequestDraft {
  const rows = (list: SavedRow[]): ExtraRow[] =>
    list.map((r) => ({ id: crypto.randomUUID(), ...r }))
  return {
    ...createDraft(operation),
    path: { ...saved.params.path },
    query: { ...saved.params.query },
    header: { ...saved.params.headers },
    extraQuery: rows(saved.extra.query),
    extraHeaders: rows(saved.extra.headers),
    body: saved.body,
    form:
      saved.form.length > 0
        ? saved.form.map((r) =>
            newFormRow({
              name: r.name,
              kind: r.kind,
              value: r.value,
              fileName: r.fileName,
              contentType: r.contentType,
            }),
          )
        : createDraft(operation).form,
    auth: saved.auth,
  }
}

export function serializeSaved(saved: SavedRequest): string {
  const { operationId, ...rest } = saved.operation
  const doc = new YAML.Document({
    name: saved.name,
    service: saved.service,
    operation: operationId ? { operationId, ...rest } : rest,
    auth: saved.auth,
    params: saved.params,
    ...(saved.extra.query.length > 0 || saved.extra.headers.length > 0
      ? { extra: saved.extra }
      : {}),
    body: saved.body,
    ...(saved.form.length > 0
      ? {
          form: saved.form.map((r) => ({
            name: r.name,
            ...(r.kind === 'file' ? { file: r.fileName } : { value: r.value }),
            ...(r.contentType ? { contentType: r.contentType } : {}),
          })),
        }
      : {}),
  })
  YAML.visit(doc, {
    Pair(_, pair) {
      const key = YAML.isScalar(pair.key) ? pair.key.value : undefined
      if (
        key === 'body' &&
        YAML.isScalar(pair.value) &&
        typeof pair.value.value === 'string' &&
        pair.value.value.includes('\n')
      ) {
        pair.value.type = 'BLOCK_LITERAL'
      }
    },
  })
  return doc.toString({ lineWidth: 0 })
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function strings(value: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(asRecord(value))) {
    if (v !== null && v !== undefined) out[k] = String(v)
  }
  return out
}

function readRows(value: unknown): SavedRow[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((item: unknown) => {
    const r = asRecord(item)
    return typeof r.name === 'string'
      ? [{ name: r.name, value: String(r.value ?? '') }]
      : []
  })
}

function readForm(value: unknown): SavedFormRow[] {
  if (!Array.isArray(value)) return []
  const rows: SavedFormRow[] = []
  for (const item of value as unknown[]) {
    const r = asRecord(item)
    if (typeof r.name !== 'string' || r.name === '') continue
    const isFile = typeof r.file === 'string'
    rows.push({
      name: r.name,
      kind: isFile ? 'file' : 'text',
      value: isFile ? '' : String(r.value ?? ''),
      fileName: isFile ? String(r.file) : '',
      contentType: typeof r.contentType === 'string' ? r.contentType : '',
    })
  }
  return rows
}

export type ParsedSaved =
  { ok: true; saved: SavedRequest } | { ok: false; error: string }

/** Reads a file written by Opi or by hand. Missing optional parts get defaults; wrong shapes are an error. */
export function parseSaved(text: string): ParsedSaved {
  let root: Record<string, unknown>
  try {
    const parsed: unknown = YAML.parse(text)
    if (asRecord(parsed) !== parsed)
      return { ok: false, error: 'not a YAML mapping' }
    root = parsed as Record<string, unknown>
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof Error ? error.message.split('\n')[0] : 'invalid YAML',
    }
  }

  const op = asRecord(root.operation)
  if (typeof root.name !== 'string' || root.name.trim() === '')
    return { ok: false, error: 'no name' }
  if (typeof root.service !== 'string' || root.service === '')
    return { ok: false, error: 'no service' }
  if (typeof op.method !== 'string' || typeof op.path !== 'string')
    return { ok: false, error: 'operation needs a method and a path' }
  const auth = root.auth ?? NO_AUTH
  if (typeof auth !== 'string' || auth === '')
    return {
      ok: false,
      error: 'auth must be the id of an auth profile, or none',
    }

  const params = asRecord(root.params)
  const extra = asRecord(root.extra)
  return {
    ok: true,
    saved: {
      name: root.name,
      service: root.service,
      operation: {
        operationId:
          typeof op.operationId === 'string' && op.operationId
            ? op.operationId
            : undefined,
        method: op.method.toUpperCase(),
        path: op.path,
      },
      auth,
      params: {
        path: strings(params.path),
        query: strings(params.query),
        headers: strings(params.headers),
      },
      extra: { query: readRows(extra.query), headers: readRows(extra.headers) },
      body: typeof root.body === 'string' ? root.body : '',
      form: readForm(root.form),
    },
  }
}

/** `saved/<service>/<slug of the name>.opi.yaml`, numbered when that file already exists. */
export function fileNameFor(
  service: string,
  name: string,
  taken: Set<string>,
): string {
  const slug =
    name
      .toLowerCase()
      .replace(/đ/g, 'd')
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60)
      .replace(/-+$/, '') || 'request'
  const dir = /^[A-Za-z0-9_-]+$/.test(service) ? service : 'other'
  let candidate = `saved/${dir}/${slug}.opi.yaml`
  for (let n = 2; taken.has(candidate); n++) {
    candidate = `saved/${dir}/${slug}-${n}.opi.yaml`
  }
  return candidate
}
