import { describe, expect, it } from 'vitest'
import { parseSpec } from '#/lib/openapi/parse'
import type { ParsedOperation } from '#/lib/openapi/types'
import {
  buildRequest,
  buildUrl,
  createDraft,
  missingRequired,
  readParams,
} from './draft'
import type { RequestDraft } from './draft'

const BASE = 'https://orderlyn.test'

async function operation(
  method: string,
  path: string,
  extra: Record<string, unknown> = {},
): Promise<ParsedOperation> {
  const spec = await parseSpec(
    JSON.stringify({
      openapi: '3.1.0',
      info: { title: 't', version: '1' },
      paths: { [path]: { [method]: { responses: {}, ...extra } } },
    }),
  )
  return spec.operations[0]
}

const param = (name: string, location: string, required = false) => ({
  name,
  in: location,
  required,
  schema: { type: 'string' },
})

const draftWith = (base: RequestDraft, patch: Partial<RequestDraft>) => ({
  ...base,
  ...patch,
})

describe('buildUrl', () => {
  it('fills path parameters, encoded, and leaves an empty one visible', async () => {
    const op = await operation('get', '/roles/{roleId}/users/{userId}', {
      parameters: [param('roleId', 'path'), param('userId', 'path')],
    })
    const draft = draftWith(createDraft(op), { path: { roleId: 'a b/c' } })

    expect(buildUrl(BASE, op, draft)).toBe(
      `${BASE}/roles/a%20b%2Fc/users/{userId}`,
    )
  })

  it('adds filled query parameters and extra ones, and skips empty optional ones', async () => {
    const op = await operation('get', '/items', {
      parameters: [
        param('page', 'query'),
        param('q', 'query'),
        param('sort', 'query'),
      ],
    })
    const draft = draftWith(createDraft(op), {
      query: { page: '2', q: 'a&b' },
      extraQuery: [
        { id: '1', name: 'debug', value: 'true' },
        { id: '2', name: '  ', value: 'ignored' },
      ],
    })

    expect(buildUrl(BASE, op, draft)).toBe(
      `${BASE}/items?page=2&q=a%26b&debug=true`,
    )
  })

  it('still sends a required query parameter that is empty', async () => {
    const op = await operation('get', '/items', {
      parameters: [param('tenant', 'query', true)],
    })
    expect(buildUrl(BASE, op, createDraft(op))).toBe(`${BASE}/items?tenant=`)
  })

  it('handles a base URL with a trailing slash', async () => {
    const op = await operation('get', '/items')
    expect(buildUrl(`${BASE}/`, op, createDraft(op))).toBe(`${BASE}/items`)
  })
})

describe('buildRequest', () => {
  it('sends header parameters and extra headers', async () => {
    const op = await operation('get', '/items', {
      parameters: [param('X-Tenant', 'header'), param('X-Empty', 'header')],
    })
    const draft = draftWith(createDraft(op), {
      header: { 'X-Tenant': 'acme' },
      extraHeaders: [{ id: '1', name: 'x-trace', value: 'abc' }],
    })

    expect(
      buildRequest({ baseUrl: BASE, operation: op, draft }).headers,
    ).toEqual([
      ['X-Tenant', 'acme'],
      ['x-trace', 'abc'],
    ])
  })

  it('sends the body with the content type of the spec, for a POST', async () => {
    const op = await operation('post', '/items', {
      requestBody: {
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: { name: { type: 'string' } },
            },
          },
        },
      },
    })
    const draft = createDraft(op)

    const request = buildRequest({ baseUrl: BASE, operation: op, draft })

    expect(request.method).toBe('POST')
    expect(request.body).toBe('{\n  "name": ""\n}')
    expect(request.headers).toContainEqual(['content-type', 'application/json'])
  })

  it('does not send a body on a GET, even if the editor has text', async () => {
    const op = await operation('get', '/items')
    const request = buildRequest({
      baseUrl: BASE,
      operation: op,
      draft: draftWith(createDraft(op), { body: '{}' }),
    })

    expect(request.body).toBeNull()
    expect(request.headers).toEqual([])
  })

  it('does not send an emptied body, and does not override a content-type the user set', async () => {
    const op = await operation('post', '/items', {
      requestBody: { content: { 'application/json': { schema: {} } } },
    })

    expect(
      buildRequest({
        baseUrl: BASE,
        operation: op,
        draft: draftWith(createDraft(op), { body: '  ' }),
      }).body,
    ).toBeNull()

    const own = draftWith(createDraft(op, 'user'), {
      body: 'x',
      extraHeaders: [{ id: '1', name: 'Content-Type', value: 'text/plain' }],
    })
    expect(
      buildRequest({ baseUrl: BASE, operation: op, draft: own }).headers,
    ).toEqual([['Content-Type', 'text/plain']])
  })

  it('adds the header of the chosen profile unless it is None or the user set Authorization', async () => {
    const op = await operation('get', '/items')
    const input = {
      baseUrl: BASE,
      operation: op,
      authorization: { name: 'authorization', value: 'Bearer abc' },
    }

    expect(
      buildRequest({ ...input, draft: createDraft(op, 'user') }).headers,
    ).toEqual([['authorization', 'Bearer abc']])
    expect(
      buildRequest({
        ...input,
        draft: draftWith(createDraft(op), { auth: 'none' }),
      }).headers,
    ).toEqual([])
    const own = draftWith(createDraft(op), {
      extraHeaders: [{ id: '1', name: 'Authorization', value: 'Basic x' }],
    })
    expect(buildRequest({ ...input, draft: own }).headers).toEqual([
      ['Authorization', 'Basic x'],
    ])
  })

  it('uses the header name the profile asks for', async () => {
    const op = await operation('get', '/items')
    const request = buildRequest({
      baseUrl: BASE,
      operation: op,
      draft: createDraft(op, 'key'),
      authorization: { name: 'X-Api-Key', value: 'k1' },
    })
    expect(request.headers).toEqual([['X-Api-Key', 'k1']])
  })
})

describe('createDraft / readParams / missingRequired', () => {
  it('lists path, query and header parameters, a path one always required', async () => {
    const op = await operation('get', '/a/{id}', {
      parameters: [
        { name: 'id', in: 'path', schema: { type: 'string', format: 'uuid' } },
        param('q', 'query'),
        param('X-H', 'header', true),
        { name: 'sid', in: 'cookie', schema: { type: 'string' } },
      ],
    })

    expect(readParams(op)).toEqual([
      {
        name: 'id',
        location: 'path',
        required: true,
        type: 'string (uuid)',
        description: '',
      },
      {
        name: 'q',
        location: 'query',
        required: false,
        type: 'string',
        description: '',
      },
      {
        name: 'X-H',
        location: 'header',
        required: true,
        type: 'string',
        description: '',
      },
    ])
  })

  it('reports the required parameters that are still empty', async () => {
    const op = await operation('get', '/a/{id}', {
      parameters: [
        param('id', 'path'),
        param('X-H', 'header', true),
        param('q', 'query'),
      ],
    })
    const draft = createDraft(op)

    expect(missingRequired(op, draft)).toEqual(['path:id', 'header:X-H'])
    expect(
      missingRequired(
        op,
        draftWith(draft, { path: { id: '7' }, header: { 'X-H': ' ' } }),
      ),
    ).toEqual(['header:X-H'])
  })

  it('starts with the example body, and no body text when the operation has none', async () => {
    const withBody = await operation('post', '/a', {
      requestBody: {
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: { email: { type: 'string', format: 'email' } },
            },
          },
        },
      },
    })
    expect(createDraft(withBody).body).toBe(
      '{\n  "email": "user@example.test"\n}',
    )
    expect(createDraft(await operation('get', '/a')).body).toBe('')
    expect(
      createDraft(
        await operation('post', '/a', {
          requestBody: { content: { 'multipart/form-data': {} } },
        }),
      ).body,
    ).toBe('')
  })
})
