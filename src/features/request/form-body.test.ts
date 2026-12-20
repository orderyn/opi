import { describe, expect, it } from 'vitest'
import { parseSpec } from '#/lib/openapi/parse'
import type { ParsedOperation } from '#/lib/openapi/types'
import {
  bodyMode,
  buildRequest,
  createDraft,
  filesToChoose,
  formParts,
  newFormRow,
  normalizeDraft,
} from './draft'

const BASE = 'https://api.test'

async function upload(
  contentType: string,
  schema: unknown,
  encoding?: unknown,
): Promise<ParsedOperation> {
  const spec = await parseSpec(
    JSON.stringify({
      openapi: '3.1.0',
      info: { title: 't', version: '1' },
      paths: {
        '/documents': {
          post: {
            responses: {},
            requestBody: { content: { [contentType]: { schema, encoding } } },
          },
        },
      },
    }),
  )
  return spec.operations[0]
}

const multipartSchema = {
  type: 'object',
  required: ['file'],
  properties: {
    file: { type: 'string', format: 'binary' },
    attachments: {
      type: 'array',
      items: { type: 'string', format: 'binary' },
    },
    title: { type: 'string' },
    meta: {
      type: 'object',
      properties: { tags: { type: 'array', items: { type: 'string' } } },
    },
    avatar: { type: 'string', contentMediaType: 'image/png' },
    key: { type: 'string', format: 'byte' },
  },
}

describe('bodyMode', () => {
  it('is multipart or urlencoded for a form body, text for everything else', async () => {
    expect(bodyMode(await upload('multipart/form-data', multipartSchema))).toBe(
      'multipart',
    )
    expect(
      bodyMode(await upload('application/x-www-form-urlencoded', {})),
    ).toBe('urlencoded')
    expect(bodyMode(await upload('application/json', {}))).toBe('text')
    expect(bodyMode(await upload('text/plain', {}))).toBe('text')
  })
})

describe('the rows of a multipart body', () => {
  it('start from the properties of the schema', async () => {
    const draft = createDraft(
      await upload('multipart/form-data', multipartSchema),
    )

    expect(draft.form.map((r) => [r.name, r.kind, r.contentType])).toEqual([
      ['file', 'file', ''],
      ['attachments', 'file', ''],
      ['title', 'text', ''],
      ['meta', 'text', 'application/json'],
      ['avatar', 'file', ''],
      ['key', 'text', ''],
    ])
    expect(draft.form.find((r) => r.name === 'meta')?.value).toBe(
      '{"tags":[""]}',
    )
    expect(draft.body).toBe('')
  })

  it('use the content type of the spec encoding', async () => {
    const draft = createDraft(
      await upload(
        'multipart/form-data',
        {
          type: 'object',
          properties: { photo: { type: 'string', format: 'binary' } },
        },
        { photo: { contentType: 'image/png, image/jpeg' } },
      ),
    )
    expect(draft.form[0].contentType).toBe('image/png, image/jpeg')
  })

  it('are empty when the operation takes JSON, even if it also offers a form', async () => {
    const spec = await parseSpec(
      JSON.stringify({
        openapi: '3.1.0',
        info: { title: 't', version: '1' },
        paths: {
          '/x': {
            post: {
              responses: {},
              requestBody: {
                content: {
                  'multipart/form-data': { schema: multipartSchema },
                  'application/json': { schema: { type: 'object' } },
                },
              },
            },
          },
        },
      }),
    )
    expect(createDraft(spec.operations[0]).form).toEqual([])
  })
})

describe('buildRequest for a form body', () => {
  it('sends multipart parts, with no content-type of its own', async () => {
    const op = await upload('multipart/form-data', multipartSchema)
    const draft = {
      ...createDraft(op),
      form: [
        newFormRow({ name: 'title', value: 'Hello' }),
        newFormRow({ name: 'empty', value: '' }),
        newFormRow({
          name: 'meta',
          value: '{"a":1}',
          contentType: 'application/json',
        }),
        newFormRow({
          name: 'file',
          kind: 'file',
          fileName: 'a.pdf',
          path: 'C:\\files\\a.pdf',
          size: 3,
        }),
        newFormRow({ name: 'later', kind: 'file', fileName: 'b.pdf' }),
        newFormRow({ name: '  ', value: 'no name' }),
      ],
    }

    const request = buildRequest({ baseUrl: BASE, operation: op, draft })

    expect(request.body).toBeNull()
    expect(request.headers).toEqual([])
    expect(request.multipart).toEqual([
      { kind: 'text', name: 'title', value: 'Hello', contentType: undefined },
      {
        kind: 'text',
        name: 'meta',
        value: '{"a":1}',
        contentType: 'application/json',
      },
      {
        kind: 'file',
        name: 'file',
        path: 'C:\\files\\a.pdf',
        fileName: 'a.pdf',
        contentType: undefined,
      },
    ])
  })

  it('sends nothing when no field has anything in it', async () => {
    const op = await upload('multipart/form-data', {
      type: 'object',
      properties: {
        file: { type: 'string', format: 'binary' },
        title: { type: 'string' },
      },
    })
    const request = buildRequest({
      baseUrl: BASE,
      operation: op,
      draft: createDraft(op),
    })
    expect(request.multipart).toBeNull()
    expect(request.body).toBeNull()
  })

  it('does not send a form on a GET', async () => {
    const op = {
      ...(await upload('multipart/form-data', multipartSchema)),
      method: 'GET' as const,
    }
    const draft = {
      ...createDraft(op),
      form: [newFormRow({ name: 'a', value: 'b' })],
    }
    expect(
      buildRequest({ baseUrl: BASE, operation: op, draft }).multipart,
    ).toBeNull()
  })

  it('builds an urlencoded body and its content type', async () => {
    const op = await upload('application/x-www-form-urlencoded', {
      type: 'object',
      properties: { q: { type: 'string' }, note: { type: 'string' } },
    })
    const draft = {
      ...createDraft(op),
      form: [
        newFormRow({ name: 'q', value: 'a b&c=d' }),
        newFormRow({ name: 'note', value: 'é' }),
        newFormRow({ name: 'skipped', value: '' }),
      ],
    }

    const request = buildRequest({ baseUrl: BASE, operation: op, draft })

    expect(request.body).toBe('q=a+b%26c%3Dd&note=%C3%A9')
    expect(request.headers).toEqual([
      ['content-type', 'application/x-www-form-urlencoded'],
    ])
    expect(request.multipart).toBeUndefined()
  })

  it('leaves a JSON body alone', async () => {
    const op = await upload('application/json', {
      type: 'object',
      properties: { a: { type: 'string' } },
    })
    const draft = { ...createDraft(op), body: '{"a":"x"}' }
    const request = buildRequest({ baseUrl: BASE, operation: op, draft })
    expect(request.body).toBe('{"a":"x"}')
    expect(request.multipart).toBeUndefined()
  })
})

describe('files that must be chosen again', () => {
  it('are the file rows with a name but no path', () => {
    const draft = {
      ...normalizeDraft({}),
      form: [
        newFormRow({ name: 'a', kind: 'file', fileName: 'a.pdf' }),
        newFormRow({
          name: 'b',
          kind: 'file',
          fileName: 'b.pdf',
          path: 'C:\\b.pdf',
        }),
        newFormRow({ name: 'c', kind: 'file' }),
      ],
    }
    expect(filesToChoose(draft).map((r) => r.name)).toEqual(['a'])
    expect(formParts(draft.form).map((p) => p.name)).toEqual(['b'])
  })
})

describe('normalizeDraft', () => {
  it('fills in what a draft from an older Opi does not have', () => {
    const old = {
      path: { id: '1' },
      query: {},
      header: {},
      extraQuery: [],
      extraHeaders: [],
      body: '{}',
      auth: 'user',
    }
    expect(normalizeDraft(old)).toEqual({ ...old, form: [] })
    expect(normalizeDraft({}).auth).toBe('none')
  })

  it('gives rows read from a file their defaults', () => {
    const draft = normalizeDraft({
      form: [{ id: 'x', name: 'a', kind: 'file', fileName: 'a.pdf' } as never],
    })
    expect(draft.form[0]).toMatchObject({
      name: 'a',
      path: '',
      size: 0,
      value: '',
    })
  })
})
