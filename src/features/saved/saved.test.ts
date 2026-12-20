import { describe, expect, it } from 'vitest'
import type { RequestDraft } from '#/features/request/draft'
import type { ParsedOperation } from '#/lib/openapi/types'
import { matchSaved, refreshedOperation } from './match'
import {
  draftFromSaved,
  fileNameFor,
  parseSaved,
  savedFromDraft,
  serializeSaved,
} from './model'
import { newFormRow } from '#/features/request/draft'
import { redactDraft } from './redact'

function op(
  method: ParsedOperation['method'],
  path: string,
  operationId?: string,
): ParsedOperation {
  return {
    key: `${method} ${path}`,
    method,
    path,
    operationId,
    summary: undefined,
    tags: [],
    deprecated: false,
    parameters: [],
    requestBody: undefined,
    responses: {},
    signature: '',
  }
}

const draft: RequestDraft = {
  path: { id: '42' },
  query: { page: '1' },
  header: {},
  extraQuery: [{ id: 'a', name: 'debug', value: 'true' }],
  extraHeaders: [{ id: 'b', name: 'X-Trace', value: 'abc' }],
  body: '{\n  "name": "T-shirt",\n  "variants": []\n}',
  form: [],
  auth: 'vendor',
}

describe('saved request file', () => {
  it('writes the layout of DESIGN.md 4.5 and reads it back', () => {
    const create = op('POST', '/api/v1/products', 'createProduct')
    const saved = savedFromDraft(
      'Create product with 2 variants',
      'product',
      create,
      draft,
    )

    const text = serializeSaved(saved)

    expect(text).toContain('name: Create product with 2 variants')
    expect(text).toContain('service: product')
    expect(text).toContain('operationId: createProduct')
    expect(text).toContain('auth: vendor')
    expect(text).toMatch(/body: \|/)
    const parsed = parseSaved(text)
    expect(parsed).toEqual({ ok: true, saved })
  })

  it('keeps awkward text in the body and names', () => {
    const saved = savedFromDraft(
      'Colon: "quote" # hash',
      'auth',
      op('POST', '/x'),
      {
        ...draft,
        body: '  leading space\n\ttab\n"quotes": \'single\'\n',
        auth: 'none',
      },
    )
    const back = parseSaved(serializeSaved(saved))
    expect(back).toEqual({ ok: true, saved })
  })

  it('fills in defaults for a hand-written file', () => {
    const result = parseSaved(
      'name: Ping\nservice: auth\noperation:\n  method: get\n  path: /ping\n',
    )
    expect(result).toEqual({
      ok: true,
      saved: {
        name: 'Ping',
        service: 'auth',
        operation: { operationId: undefined, method: 'GET', path: '/ping' },
        auth: 'none',
        params: { path: {}, query: {}, headers: {} },
        extra: { query: [], headers: [] },
        body: '',
        form: [],
      },
    })
  })

  it('reports what is wrong with a bad file', () => {
    expect(parseSaved('- a\n- b')).toMatchObject({ ok: false })
    expect(parseSaved('name: x')).toEqual({ ok: false, error: 'no service' })
    expect(parseSaved('service: a')).toEqual({ ok: false, error: 'no name' })
    expect(parseSaved('name: x\nservice: a\noperation: {}')).toMatchObject({
      ok: false,
    })
    expect(
      parseSaved(
        'name: x\nservice: a\nauth: [a]\noperation: {method: GET, path: /}',
      ),
    ).toMatchObject({ ok: false })
    expect(parseSaved('name: [unclosed')).toMatchObject({ ok: false })
  })

  it('turns back into editor state, with the saved body instead of the example', () => {
    const saved = savedFromDraft('n', 's', op('POST', '/x'), draft)
    const back = draftFromSaved(saved, op('POST', '/x'))
    expect(back).toMatchObject({
      path: { id: '42' },
      query: { page: '1' },
      body: draft.body,
      auth: 'vendor',
    })
    expect(back.extraHeaders).toMatchObject([{ name: 'X-Trace', value: 'abc' }])
    expect(back.extraHeaders[0].id).toBeTruthy()
  })
})

describe('fileNameFor', () => {
  it('makes a readable file name inside the service folder', () => {
    expect(
      fileNameFor('product', 'Create product (2 variants)!', new Set()),
    ).toBe('saved/product/create-product-2-variants.opi.yaml')
    expect(fileNameFor('auth', 'Đăng nhập', new Set())).toBe(
      'saved/auth/dang-nhap.opi.yaml',
    )
    expect(fileNameFor('auth', '???', new Set())).toBe(
      'saved/auth/request.opi.yaml',
    )
  })

  it('numbers a name that is taken', () => {
    const taken = new Set([
      'saved/auth/login.opi.yaml',
      'saved/auth/login-2.opi.yaml',
    ])
    expect(fileNameFor('auth', 'Login', taken)).toBe(
      'saved/auth/login-3.opi.yaml',
    )
  })

  it('never lets a service id leave its folder', () => {
    expect(fileNameFor('../x', 'a', new Set())).toBe('saved/other/a.opi.yaml')
  })
})

describe('matchSaved', () => {
  const saved = savedFromDraft(
    'n',
    'product',
    op('POST', '/api/v1/products', 'createProduct'),
    draft,
  )

  it('matches by operationId first, even when the path moved', () => {
    const moved = op('POST', '/api/v2/products', 'createProduct')
    expect(matchSaved(saved, [moved])).toEqual({
      kind: 'matched',
      operation: moved,
      by: 'operationId',
    })
  })

  it('falls back to method + path when the method was renamed', () => {
    const renamed = op('POST', '/api/v1/products', 'addProduct')
    expect(matchSaved(saved, [renamed])).toEqual({
      kind: 'matched',
      operation: renamed,
      by: 'path',
    })
  })

  it('prefers method + path when the ids only differ by springdoc numbering', () => {
    const first = op('POST', '/api/v1/other', 'createProduct')
    const second = op('POST', '/api/v1/products', 'createProduct_1')
    expect(matchSaved(saved, [first, second])).toEqual({
      kind: 'matched',
      operation: second,
      by: 'path',
    })
  })

  it('is orphaned when neither matches', () => {
    expect(matchSaved(saved, [op('GET', '/api/v1/products', 'list')])).toEqual({
      kind: 'orphaned',
    })
    expect(matchSaved(saved, [])).toEqual({ kind: 'orphaned' })
  })

  it('does not match a different method on the same path', () => {
    const noId = { ...saved, operation: { method: 'POST', path: '/p' } }
    expect(matchSaved(noId, [op('GET', '/p', 'g')])).toEqual({
      kind: 'orphaned',
    })
  })
})

describe('refreshedOperation', () => {
  const saved = savedFromDraft('n', 'product', op('POST', '/p', 'old'), draft)

  it('updates the stored operation when the spec changed it', () => {
    const next = refreshedOperation(saved, op('POST', '/p', 'new'))
    expect(next?.operation).toEqual({
      operationId: 'new',
      method: 'POST',
      path: '/p',
    })
  })

  it('leaves an unchanged one alone', () => {
    expect(refreshedOperation(saved, op('POST', '/p', 'old'))).toBeUndefined()
  })
})

describe('redactDraft', () => {
  it('blanks passwords and tokens in the body, keeping the layout', () => {
    const r = redactDraft({
      ...draft,
      body: '{\n  "email": "a@b.test",\n  "rawPassword": "hunter22",\n  "refreshToken": "r-1"\n}',
    })
    expect(r.changed).toBe(true)
    expect(r.draft.body).toBe(
      '{\n  "email": "a@b.test",\n  "rawPassword": "",\n  "refreshToken": ""\n}',
    )
  })

  it('also works on a body that is not valid JSON', () => {
    const r = redactDraft({ ...draft, body: '{ "password": "x", oops' })
    expect(r.draft.body).toBe('{ "password": "", oops')
  })

  it('masks a typed Authorization header and blanks other secret names', () => {
    const typed: RequestDraft = {
      ...draft,
      extraHeaders: [
        { id: '1', name: 'Authorization', value: 'Bearer real' },
        { id: '2', name: 'X-Api-Key', value: 'k' },
        { id: '3', name: 'X-Trace', value: 'ok' },
      ],
      query: { access_token: 'abc', page: '2' },
    }
    const saved = redactDraft(typed)
    expect(saved.draft.extraHeaders.map((h) => h.value)).toEqual(['', '', 'ok'])
    expect(saved.draft.query).toEqual({ access_token: '', page: '2' })

    const hist = redactDraft(typed, { authorizationMask: 'Bearer ***' })
    expect(hist.draft.extraHeaders.map((h) => h.value)).toEqual([
      'Bearer ***',
      '',
      'ok',
    ])
  })

  it('reports no change when there was nothing secret', () => {
    const r = redactDraft({ ...draft, body: '{"rawPassword": ""}' })
    expect(r.changed).toBe(false)
    expect(r.draft).toEqual({ ...draft, body: '{"rawPassword": ""}' })
  })
})

describe('form bodies in a saved request', () => {
  const uploadOp = {
    ...({} as ParsedOperation),
    key: 'POST /docs',
    method: 'POST' as const,
    path: '/docs',
    operationId: 'upload',
    parameters: [],
    requestBody: undefined,
  }
  const formDraft: RequestDraft = {
    ...draft,
    body: '',
    form: [
      newFormRow({ name: 'title', value: 'Hello' }),
      newFormRow({
        name: 'meta',
        value: '{"a":1}',
        contentType: 'application/json',
      }),
      newFormRow({
        name: 'file',
        kind: 'file',
        fileName: 'a.pdf',
        path: 'C:\\Users\\me\\a.pdf',
        size: 9,
      }),
    ],
  }

  it('is written with the file name only, and read back', () => {
    const { draft: clean } = redactDraft(formDraft)
    const saved = savedFromDraft('Upload', 'docs', uploadOp, clean)

    const text = serializeSaved(saved)

    expect(text).toContain('form:')
    expect(text).toContain('file: a.pdf')
    expect(text).not.toContain('Users')
    expect(parseSaved(text)).toEqual({ ok: true, saved })
    expect(saved.form).toEqual([
      {
        name: 'title',
        kind: 'text',
        value: 'Hello',
        fileName: '',
        contentType: '',
      },
      {
        name: 'meta',
        kind: 'text',
        value: '{"a":1}',
        fileName: '',
        contentType: 'application/json',
      },
      {
        name: 'file',
        kind: 'file',
        value: '',
        fileName: 'a.pdf',
        contentType: '',
      },
    ])
  })

  it('opens with the file named but not chosen', () => {
    const saved = savedFromDraft('Upload', 'docs', uploadOp, formDraft)
    const back = draftFromSaved(saved, uploadOp)
    expect(back.form.map((r) => [r.name, r.kind, r.fileName, r.path])).toEqual([
      ['title', 'text', '', ''],
      ['meta', 'text', '', ''],
      ['file', 'file', 'a.pdf', ''],
    ])
  })

  it('leaves out the form of a file that has none', () => {
    expect(
      serializeSaved(savedFromDraft('n', 's', uploadOp, draft)),
    ).not.toContain('form:')
  })

  it('redacts a secret text field and drops the path of a file, without calling it a secret', () => {
    const r = redactDraft({
      ...formDraft,
      form: [
        newFormRow({ name: 'api_key', value: 'abc' }),
        ...formDraft.form.slice(2),
      ],
    })
    expect(r.changed).toBe(true)
    expect(r.draft.form[0].value).toBe('')
    expect(r.draft.form[1]).toMatchObject({
      fileName: 'a.pdf',
      path: '',
      size: 0,
    })

    expect(redactDraft(formDraft).changed).toBe(false)
  })
})
