import type { HttpRequest, HttpResponse, TokenApi } from '#/lib/tauri'

/** An unsigned JWT with the given payload, for tests. */
export function fakeJwt(payload: unknown): string {
  const b64 = (v: unknown) =>
    btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(v))))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '')
  return `${b64({ alg: 'none' })}.${b64(payload)}.sig`
}

export function jsonResponse(status: number, body: unknown): HttpResponse {
  const text = body === undefined ? '' : JSON.stringify(body)
  return {
    status,
    headers: [['content-type', 'application/json']],
    body: text,
    bodyIsBase64: false,
    durationMs: 1,
    sizeBytes: text.length,
  }
}

/** A keychain that lives in a Map. */
export function memoryTokens(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial))
  const api: TokenApi = {
    get: (env, profile) =>
      Promise.resolve(data.get(`${env}:${profile}`) ?? null),
    set: (env, profile, secret) => {
      data.set(`${env}:${profile}`, secret)
      return Promise.resolve()
    },
    clear: (env, profile) => {
      data.delete(`${env}:${profile}`)
      return Promise.resolve()
    },
  }
  return { api, data }
}

export type Handler = (
  request: HttpRequest,
) => HttpResponse | Promise<HttpResponse>
