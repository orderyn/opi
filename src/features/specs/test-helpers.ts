import type { HttpResponse, SendFn } from '#/lib/tauri'
import type { CachedSpec, SpecCache } from './cache'

interface OpSpec {
  path: string
  method?: string
  /** Changing this changes the operation's signature. */
  body?: string
}

/** A minimal springdoc-like OpenAPI 3.1 document. */
export function makeSpec(ops: OpSpec[]): string {
  const paths: Record<string, Record<string, unknown>> = {}
  for (const op of ops) {
    paths[op.path] ??= {}
    paths[op.path][op.method ?? 'get'] = {
      operationId: `${op.method ?? 'get'}${op.path.replace(/\W/g, '_')}`,
      tags: ['things'],
      requestBody: op.body
        ? {
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: { [op.body]: { type: 'string' } },
                },
              },
            },
          }
        : undefined,
      responses: { '200': { description: 'OK' } },
    }
  }
  return JSON.stringify({
    openapi: '3.1.0',
    info: { title: 'test', version: 'v0' },
    paths,
  })
}

export function ok(body: string): HttpResponse {
  return {
    status: 200,
    headers: [],
    body,
    bodyIsBase64: false,
    durationMs: 1,
    sizeBytes: body.length,
  }
}

export function status(code: number, body = ''): HttpResponse {
  return { ...ok(body), status: code }
}

export type Reply = HttpResponse | Error | { kind: string; message: string }

/** A `send` that answers per URL with a settable reply, and counts the calls. */
export function fakeSend() {
  const replies = new Map<string, Reply>()
  const calls: string[] = []
  const send: SendFn = (request) => {
    calls.push(request.url)
    const reply = replies.get(request.url)
    if (reply === undefined) return Promise.resolve(status(404))
    if ('status' in reply) return Promise.resolve(reply)
    return Promise.reject(reply)
  }
  return {
    send,
    calls,
    reply: (url: string, value: Reply) => void replies.set(url, value),
  }
}

export function memoryCache(initial: Record<string, CachedSpec> = {}) {
  const entries = new Map(Object.entries(initial))
  const writes: string[] = []
  const cache: SpecCache = {
    get: (env, service) =>
      Promise.resolve(entries.get(`${env}/${service}`) ?? null),
    set: (env, service, entry) => {
      entries.set(`${env}/${service}`, entry)
      writes.push(`${env}/${service}`)
      return Promise.resolve()
    },
  }
  return { cache, entries, writes }
}
