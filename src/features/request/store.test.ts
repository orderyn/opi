import { describe, expect, it, vi } from 'vitest'
import { parseSpec } from '#/lib/openapi/parse'
import type { HttpRequest, HttpResponse, SendFn } from '#/lib/tauri'
import { RequestStore } from './store'
import type { Authorize } from './store'

const h = (value: string) => ({ name: 'authorization', value })

async function loginOperation() {
  const spec = await parseSpec(
    JSON.stringify({
      openapi: '3.1.0',
      info: { title: 't', version: '1' },
      paths: {
        '/login': {
          post: {
            responses: {},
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
          },
        },
      },
    }),
  )
  return spec.operations[0]
}

const ok: HttpResponse = {
  status: 200,
  headers: [],
  body: '{}',
  bodyIsBase64: false,
  durationMs: 3,
  sizeBytes: 2,
}

describe('RequestStore', () => {
  it('creates the entry once, with the example body, and keeps later edits', async () => {
    const op = await loginOperation()
    const store = new RequestStore(() => Promise.resolve(ok))

    store.ensure('auth|POST /login', op)
    store.updateDraft('auth|POST /login', (d) => ({
      ...d,
      body: '{"email":"me@x.test"}',
    }))
    store.ensure('auth|POST /login', op)

    const entry = store.getSnapshot()['auth|POST /login']!
    expect(entry.draft.body).toBe('{"email":"me@x.test"}')
    expect(entry.response).toEqual({ phase: 'idle' })
  })

  it('Reset to example restores the generated body', async () => {
    const op = await loginOperation()
    const store = new RequestStore(() => Promise.resolve(ok))
    store.ensure('k', op, 'user')
    store.updateDraft('k', (d) => ({ ...d, body: 'garbage' }))

    store.resetBody('k', op)

    expect(store.getSnapshot().k!.draft.body).toBe(
      '{\n  "email": "user@example.test"\n}',
    )
  })

  it('sends the built request and keeps the response', async () => {
    const op = await loginOperation()
    const seen: HttpRequest[] = []
    const store = new RequestStore((r) => {
      seen.push(r)
      return Promise.resolve(ok)
    })
    store.ensure('k', op, 'user')

    await store.sendRequest('k', {
      baseUrl: 'https://a.test',
      operation: op,
      authorize: () => Promise.resolve(h('Bearer t')),
    })

    expect(seen).toHaveLength(1)
    expect(seen[0]).toMatchObject({
      method: 'POST',
      url: 'https://a.test/login',
    })
    expect(seen[0].headers).toContainEqual(['authorization', 'Bearer t'])
    expect(store.getSnapshot().k!.response).toEqual({
      phase: 'done',
      request: { method: 'POST', url: 'https://a.test/login' },
      response: ok,
    })
  })

  it('shows "sending" while the request is out, and ignores a second send meanwhile', async () => {
    const op = await loginOperation()
    let release!: () => void
    let calls = 0
    const send: SendFn = () => {
      calls++
      return new Promise((resolve) => (release = () => resolve(ok)))
    }
    const store = new RequestStore(send)
    store.ensure('k', op, 'user')

    const first = store.sendRequest('k', {
      baseUrl: 'https://a.test',
      operation: op,
    })
    void store.sendRequest('k', { baseUrl: 'https://a.test', operation: op })
    expect(store.getSnapshot().k!.response).toEqual({ phase: 'sending' })
    await vi.waitFor(() => expect(calls).toBe(1))
    release()
    await first

    expect(calls).toBe(1)
    expect(store.getSnapshot().k!.response.phase).toBe('done')
  })

  it('turns a Rust error into a readable message and keeps the kind', async () => {
    const op = await loginOperation()
    const store = new RequestStore(() =>
      Promise.reject({ kind: 'connect', message: 'refused' }),
    )
    store.ensure('k', op, 'user')

    await store.sendRequest('k', { baseUrl: 'https://a.test', operation: op })

    expect(store.getSnapshot().k!.response).toMatchObject({
      phase: 'failed',
      kind: 'connect',
      message: 'Service offline: refused',
      request: { method: 'POST', url: 'https://a.test/login' },
    })
  })

  it("keeps each operation's response apart", async () => {
    const op = await loginOperation()
    const store = new RequestStore(() => Promise.resolve(ok))
    store.ensure('a', op, 'user')
    store.ensure('b', op, 'user')

    await store.sendRequest('a', { baseUrl: 'https://a.test', operation: op })

    expect(store.getSnapshot().a!.response.phase).toBe('done')
    expect(store.getSnapshot().b!.response.phase).toBe('idle')
  })
})

describe('RequestStore authorization', () => {
  const status = (n: number): HttpResponse => ({ ...ok, status: n })

  it('asks for the token of the draft slot', async () => {
    const op = await loginOperation()
    const store = new RequestStore(() => Promise.resolve(ok))
    store.ensure('k', op, 'user')
    store.updateDraft('k', (d) => ({ ...d, auth: 'vendor' }))
    const asked: unknown[][] = []

    await store.sendRequest('k', {
      baseUrl: 'https://a.test',
      operation: op,
      authorize: (...args) => {
        asked.push(args)
        return Promise.resolve(undefined)
      },
    })

    expect(asked).toEqual([['vendor']])
  })

  it('on a 401 renews the token and sends once more', async () => {
    const op = await loginOperation()
    const auths: (string | undefined)[] = []
    const store = new RequestStore((r) => {
      const a = r.headers?.find(([n]) => n === 'authorization')?.[1]
      auths.push(a)
      return Promise.resolve(a === 'Bearer new' ? ok : status(401))
    })
    store.ensure('k', op, 'user')
    const authorize: Authorize = (_slot, rejected) =>
      Promise.resolve(h(rejected ? 'Bearer new' : 'Bearer old'))

    await store.sendRequest('k', {
      baseUrl: 'https://a.test',
      operation: op,
      authorize,
    })

    expect(auths).toEqual(['Bearer old', 'Bearer new'])
    expect(store.getSnapshot().k!.response).toMatchObject({
      phase: 'done',
      response: { status: 200 },
    })
  })

  it('retries only once, and shows the second 401', async () => {
    const op = await loginOperation()
    let sends = 0
    const store = new RequestStore(() => {
      sends++
      return Promise.resolve(status(401))
    })
    store.ensure('k', op, 'user')
    const authorize: Authorize = (_slot, rejected) =>
      Promise.resolve(h(rejected ? 'Bearer new' : 'Bearer old'))

    await store.sendRequest('k', {
      baseUrl: 'https://a.test',
      operation: op,
      authorize,
    })

    expect(sends).toBe(2)
    expect(store.getSnapshot().k!.response).toMatchObject({
      response: { status: 401 },
    })
  })

  it('does not retry when no token was attached, or none could be renewed', async () => {
    const op = await loginOperation()
    let sends = 0
    const store = new RequestStore(() => {
      sends++
      return Promise.resolve(status(401))
    })
    store.ensure('a', op, 'user')
    store.ensure('b', op, 'user')

    await store.sendRequest('a', {
      baseUrl: 'https://a.test',
      operation: op,
      authorize: () => Promise.resolve(undefined),
    })
    expect(sends).toBe(1)

    await store.sendRequest('b', {
      baseUrl: 'https://a.test',
      operation: op,
      authorize: (_s, rejected) =>
        Promise.resolve(rejected ? undefined : h('Bearer old')),
    })
    expect(sends).toBe(2)
  })

  it('does not renew a token when the user typed their own Authorization header', async () => {
    const op = await loginOperation()
    let renewals = 0
    const store = new RequestStore(() => Promise.resolve(status(401)))
    store.ensure('k', op, 'user')
    store.updateDraft('k', (d) => ({
      ...d,
      extraHeaders: [{ id: '1', name: 'Authorization', value: 'Bearer mine' }],
    }))

    await store.sendRequest('k', {
      baseUrl: 'https://a.test',
      operation: op,
      authorize: (_s, rejected) => {
        if (rejected) renewals++
        return Promise.resolve(h('Bearer old'))
      },
    })

    expect(renewals).toBe(0)
  })
})
