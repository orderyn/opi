import type { RequestDraft } from '#/features/request/draft'

/** Names whose values are secrets: they are never written to a saved request or to the history. */
const SECRET_NAME = /pass(word)?|secret|token|authorization|api[-_]?key|cookie/i

/** `"rawPassword": "abc"` becomes `"rawPassword": ""` (the text around it is left alone, even if it is not valid JSON). */
const SECRET_JSON_FIELD =
  /("(?:[^"\\]|\\.)*(?:pass|secret|token|authorization|api[-_]?key|cookie)(?:[^"\\]|\\.)*"\s*:\s*)"(?:[^"\\]|\\.)*"/gi

export interface Redacted {
  draft: RequestDraft
  /** True when something was blanked, so the user can be told. */
  changed: boolean
}

export interface RedactOptions {
  /** What an `Authorization` header value becomes; any other secret becomes empty. */
  authorizationMask?: string
}

function redactValues(
  values: Record<string, string>,
  mask: (name: string, value: string) => string,
): { values: Record<string, string>; changed: boolean } {
  let changed = false
  const out: Record<string, string> = {}
  for (const [name, value] of Object.entries(values)) {
    const next = mask(name, value)
    if (next !== value) changed = true
    out[name] = next
  }
  return { values: out, changed }
}

export function redactDraft(
  draft: RequestDraft,
  { authorizationMask = '' }: RedactOptions = {},
): Redacted {
  let changed = false
  const mask = (name: string, value: string) => {
    if (value === '' || !SECRET_NAME.test(name)) return value
    return name.toLowerCase() === 'authorization' ? authorizationMask : ''
  }
  const apply = (values: Record<string, string>) => {
    const r = redactValues(values, mask)
    changed ||= r.changed
    return r.values
  }

  const rows = (list: RequestDraft['extraQuery']) =>
    list.map((row) => {
      const value = mask(row.name.trim(), row.value)
      if (value !== row.value) changed = true
      return { ...row, value }
    })

  const body = draft.body.replace(SECRET_JSON_FIELD, (whole, head: string) => {
    if (whole.endsWith('""')) return whole
    changed = true
    return `${head}""`
  })

  const form = draft.form.map((row) => {
    // A path is only good for this session and never leaves it: files are chosen again.
    if (row.kind === 'file') return { ...row, path: '', size: 0 }
    const value = mask(row.name.trim(), row.value)
    if (value !== row.value) changed = true
    return { ...row, value }
  })

  return {
    draft: {
      ...draft,
      path: apply(draft.path),
      query: apply(draft.query),
      header: apply(draft.header),
      extraQuery: rows(draft.extraQuery),
      extraHeaders: rows(draft.extraHeaders),
      body,
      form,
    },
    changed,
  }
}
