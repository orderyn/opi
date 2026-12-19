import { describe, expect, it } from 'vitest'
import type { Environment } from '#/features/environments/model'
import { orderlynLocal } from '#/features/environments/presets'
import type { HttpRequest } from '#/lib/tauri'
import { REFRESH_MARGIN_MS, AuthStore, sessionExpired } from './store'
import { fakeJwt, jsonResponse, memoryTokens } from './test-helpers'
import type { Handler } from './test-helpers'

const BASE = 'https://orderlyn.auth.localhost'
const P = {
  login: '/api/v1/auth/login',
  refresh: '/api/v1/auth/refresh',
  logout: '/api/v1/auth/logout',
  vendor: '/api/v1/auth/vendor/session',
}

/** exp is in seconds; the test clock is `clock.now` in milliseconds. */
function access(expSeconds: number, extra: Record<string, unknown> = {}) {
  return fakeJwt({ sub: 'u1', aud: 'orderlyn-api', exp: expSeconds, ...extra })
}

async function setup(
  handlers: Record<string, Handler>,
  keychain: Record<string, string> = {},
  environment: Environment = orderlynLocal(),
) {
  const clock = { now: 1_000_000_000_000 }
  const calls: HttpRequest[] = []
  const tokens = memoryTokens(keychain)
  const store = new AuthStore({
    tokens: tokens.api,
    now: () => clock.now,
    send: (request) => {
      calls.push(request)
      const path = request.url.replace(BASE, '')
      const handler = handlers[path] as Handler | undefined
      if (!handler) throw new Error(`no handler for ${path}`)
      return Promise.resolve(handler(request))
    },
  })
  await store.setEnvironment(environment)
  const secondsFromNow = (s: number) => Math.round(clock.now / 1000) + s
  return { store, clock, calls, tokens, secondsFromNow }
}

type Setup = Awaited<ReturnType<typeof setup>>

const bodyOf = (r: HttpRequest) =>
  JSON.parse(r.body ?? 'null') as Record<string, unknown>

/** A login answer with a fresh access token and the given refresh token. */
const loginAnswer = (s: () => Setup, refresh = 'r1', life = 300): Handler => {
  return () =>
    jsonResponse(200, {
      access_token: access(s().secondsFromNow(life)),
      refresh_token: refresh,
      expires_in: life,
    })
}

/** A store that is logged in as `user`, with a refresh handler that counts. */
async function loggedIn(extra: Record<string, Handler> = {}) {
  const state = { refreshes: 0 }
  const ref: { current?: Setup } = {}
  const s = await setup({
    [P.login]: (r) => loginAnswer(() => ref.current!)(r),
    [P.refresh]: () => {
      state.refreshes++
      return jsonResponse(200, {
        access_token: access(ref.current!.secondsFromNow(300), {
          n: state.refreshes,
        }),
        refresh_token: `r${state.refreshes + 1}`,
      })
    },
    ...extra,
  })
  ref.current = s
  expect(
    await s.store.login('user', { email: 'a@b.test', password: 'secret1' }),
  ).toBeNull()
  return { s, state }
}

describe('AuthStore login', () => {
  it('keeps the access token in memory and the refresh token in the keychain', async () => {
    const ref: { current?: Setup } = {}
    const s = await setup({
      [P.login]: (r) => {
        expect(bodyOf(r)).toEqual({ email: 'a@b.test', rawPassword: 'secret1' })
        return loginAnswer(() => ref.current!)(r)
      },
    })
    ref.current = s

    expect(
      await s.store.login('user', { email: 'a@b.test', password: 'secret1' }),
    ).toBeNull()

    const snap = s.store.getSnapshot()
    expect(snap.sessions.user?.claims?.sub).toBe('u1')
    expect(snap.stored.user).toBe(true)
    expect(s.tokens.data.get('local:user')).toBe('r1')
    expect(JSON.stringify(snap)).not.toContain('secret1')
    expect(JSON.stringify(snap)).not.toContain('"r1"')
  })

  it('escapes what was typed inside the JSON body', async () => {
    const ref: { current?: Setup } = {}
    const s = await setup({
      [P.login]: (r) => {
        expect(bodyOf(r).rawPassword).toBe('a"b\\c')
        return loginAnswer(() => ref.current!)(r)
      },
    })
    ref.current = s
    expect(
      await s.store.login('user', { email: 'a@b.test', password: 'a"b\\c' }),
    ).toBeNull()
  })

  it('reports a rejected login with the service message and stores nothing', async () => {
    const s = await setup({
      [P.login]: () =>
        jsonResponse(400, {
          status: 400,
          code: 'core.validation_failed',
          title: 'Validation Failed',
          errors: { rawPassword: 'size must be between 6 and 30' },
        }),
    })

    const message = await s.store.login('user', {
      email: 'a@b.test',
      password: 'x',
    })

    expect(message).toBe(
      'Validation Failed; rawPassword: size must be between 6 and 30 (core.validation_failed)',
    )
    expect(s.store.getSnapshot().sessions.user).toBeUndefined()
    expect(s.tokens.data.size).toBe(0)
  })

  it('explains a plain RFC 9457 answer without a code', async () => {
    const s = await setup({
      [P.login]: () =>
        jsonResponse(401, {
          status: 401,
          title: 'Unauthorized',
          detail: 'Bad credentials',
        }),
    })
    expect(await s.store.login('user', { email: 'a', password: 'b' })).toBe(
      'Bad credentials',
    )
  })

  it('says where it looked when the answer has no access token', async () => {
    const s = await setup({
      [P.login]: () => jsonResponse(200, { token: 'x' }),
    })
    expect(await s.store.login('user', { email: 'a', password: 'b' })).toBe(
      'The answer has no access token at "access_token|accessToken"',
    )
  })

  it('also reads camelCase, which is what the OpenAPI spec says', async () => {
    const ref: { current?: Setup } = {}
    const s = await setup({
      [P.login]: () =>
        jsonResponse(200, {
          accessToken: access(ref.current!.secondsFromNow(300)),
          refreshToken: 'r1',
        }),
    })
    ref.current = s
    expect(
      await s.store.login('user', { email: 'a', password: 'b' }),
    ).toBeNull()
    expect(s.tokens.data.get('local:user')).toBe('r1')
  })

  it('returns an error message when the service cannot be reached', async () => {
    const s = await setup({
      [P.login]: () => {
        throw { kind: 'unavailable', message: 'refused' }
      },
    })
    const message = await s.store.login('user', { email: 'a', password: 'b' })
    expect(message).toBeTruthy()
    expect(s.store.getSnapshot().busy).toBeNull()
  })
})

describe('AuthStore.authorizationFor', () => {
  it('gives the header of a logged-in profile and nothing for others', async () => {
    const { s } = await loggedIn()
    const header = await s.store.authorizationFor('user')
    expect(header?.name).toBe('Authorization')
    expect(header?.value).toMatch(/^Bearer /)
    expect(await s.store.authorizationFor('vendor')).toBeUndefined()
    expect(await s.store.authorizationFor('nope')).toBeUndefined()
  })

  it('renews a token that has less than the margin left, once for parallel requests', async () => {
    const { s, state } = await loggedIn()
    s.clock.now += 300_000 - REFRESH_MARGIN_MS + 1000

    await Promise.all([
      s.store.authorizationFor('user'),
      s.store.authorizationFor('user'),
      s.store.authorizationFor('user'),
    ])

    expect(state.refreshes).toBe(1)
    expect(s.tokens.data.get('local:user')).toBe('r2')
  })

  it('renews after a 401, but not when another request already did', async () => {
    const { s, state } = await loggedIn()
    const first = (await s.store.authorizationFor('user'))!

    const renewed = await s.store.authorizationFor('user', first.value)
    expect(state.refreshes).toBe(1)
    expect(renewed?.value).not.toBe(first.value)

    const again = await s.store.authorizationFor('user', first.value)
    expect(state.refreshes).toBe(1)
    expect(again?.value).toBe(renewed?.value)
  })

  it('clears the session and the keychain when the refresh token is rejected', async () => {
    const { s } = await loggedIn({
      [P.refresh]: () =>
        jsonResponse(401, { status: 401, code: 'auth.invalid_refresh_token' }),
    })
    s.clock.now += 400_000

    expect(await s.store.authorizationFor('user')).toBeUndefined()

    const snap = s.store.getSnapshot()
    expect(snap.sessions.user).toBeUndefined()
    expect(snap.notice).toBe('User session expired, log in again')
    expect(snap.stored.user).toBe(false)
    expect(s.tokens.data.has('local:user')).toBe(false)
  })

  it('keeps the login when the service is only unreachable', async () => {
    const { s } = await loggedIn({
      [P.refresh]: () => jsonResponse(503, undefined),
    })
    s.clock.now += 400_000

    await s.store.authorizationFor('user')

    expect(s.store.getSnapshot().stored.user).toBe(true)
    expect(s.tokens.data.get('local:user')).toBe('r1')
    expect(s.store.getSnapshot().notice).toBeNull()
  })
})

describe('AuthStore.restore', () => {
  it('turns a keychain refresh token into an access token when the environment is chosen', async () => {
    const ref: { current?: Setup } = {}
    const s = await setup(
      {
        [P.refresh]: (r) => {
          expect(bodyOf(r)).toEqual({ refreshToken: 'stored' })
          return jsonResponse(200, {
            access_token: access(ref.current!.secondsFromNow(300)),
            refresh_token: 'stored',
          })
        },
      },
      { 'local:user': 'stored' },
    )
    ref.current = s
    // the first setEnvironment ran before `ref` was set; run it again for a fresh restore
    await s.store.restore()

    expect(s.store.getSnapshot().sessions.user?.claims?.sub).toBe('u1')
    expect(s.store.getSnapshot().busy).toBeNull()
  })

  it('does nothing without a stored token', async () => {
    const s = await setup({})
    expect(s.calls).toHaveLength(0)
    expect(s.store.getSnapshot().stored.user).toBeUndefined()
  })

  it('starts logged out when the keychain is unavailable', async () => {
    const s = await setup({})
    const failing = new AuthStore({
      send: () => Promise.reject(new Error('unused')),
      tokens: {
        get: () => Promise.reject(new Error('locked')),
        set: () => Promise.resolve(),
        clear: () => Promise.resolve(),
      },
    })
    await failing.setEnvironment(orderlynLocal())
    expect(failing.getSnapshot().sessions).toEqual({})
    expect(s.calls).toHaveLength(0)
  })
})

describe('AuthStore exchange (the vendor session)', () => {
  const vendorAnswer = (s: () => Setup, life = 120): Handler => {
    return () =>
      jsonResponse(200, {
        access_token: access(s().secondsFromNow(life), {
          aud: 'seller-portal',
        }),
        expires_in: life,
      })
  }

  it('sends the user token and keeps the vendor token apart', async () => {
    const ref: { current?: Setup } = {}
    const { s } = await loggedIn({
      [P.vendor]: (r) => {
        expect(bodyOf(r)).toEqual({ vendorId: 'v1' })
        expect(r.headers?.find(([n]) => n === 'Authorization')?.[1]).toMatch(
          /^Bearer /,
        )
        return vendorAnswer(() => ref.current!)(r)
      },
    })
    ref.current = s

    expect(await s.store.exchange('vendor', { vendorId: 'v1' })).toBeNull()

    const snap = s.store.getSnapshot()
    expect(snap.sessions.vendor?.claims?.aud).toEqual(['seller-portal'])
    expect(snap.sessions.vendor?.inputs).toEqual({ vendorId: 'v1' })
    expect(s.tokens.data.has('local:vendor')).toBe(false)
  })

  it('needs the parent token first', async () => {
    const s = await setup({})
    expect(await s.store.exchange('vendor', { vendorId: 'v1' })).toBe(
      'Sign in first: Vendor needs a token from User',
    )
  })

  it('renews by asking again with what was typed', async () => {
    const ref: { current?: Setup } = {}
    let asked = 0
    const { s } = await loggedIn({
      [P.vendor]: (r) => {
        asked++
        expect(bodyOf(r)).toEqual({ vendorId: 'v1' })
        return vendorAnswer(() => ref.current!, 60)(r)
      },
    })
    ref.current = s
    await s.store.exchange('vendor', { vendorId: 'v1' })
    s.clock.now += 40_000

    const header = await s.store.authorizationFor('vendor')

    expect(asked).toBe(2)
    expect(header?.value).toMatch(/^Bearer /)
  })

  it('ends the session when the exchange is refused on renewal', async () => {
    const ref: { current?: Setup } = {}
    let refuse = false
    const { s } = await loggedIn({
      [P.vendor]: (r) =>
        refuse
          ? jsonResponse(403, { status: 403, code: 'auth.vendor_not_active' })
          : vendorAnswer(() => ref.current!, 60)(r),
    })
    ref.current = s
    await s.store.exchange('vendor', { vendorId: 'v1' })
    refuse = true
    s.clock.now += 40_000

    expect(await s.store.authorizationFor('vendor')).toBeUndefined()
    expect(s.store.getSnapshot().notice).toBe(
      'Vendor session expired, open it again',
    )
  })

  it('drops the exchanged token when the parent logs in again', async () => {
    const ref: { current?: Setup } = {}
    const { s } = await loggedIn({
      [P.vendor]: (r) => vendorAnswer(() => ref.current!)(r),
    })
    ref.current = s
    await s.store.exchange('vendor', { vendorId: 'v1' })
    expect(s.store.getSnapshot().sessions.vendor).toBeDefined()

    await s.store.login('user', { email: 'a@b.test', password: 'secret1' })

    expect(s.store.getSnapshot().sessions.vendor).toBeUndefined()
  })
})

describe('AuthStore.logout', () => {
  it('tells the service, then clears the session, its dependents and the keychain', async () => {
    const ref: { current?: Setup } = {}
    let told: Record<string, unknown> | undefined
    const { s } = await loggedIn({
      [P.vendor]: () =>
        jsonResponse(200, {
          access_token: access(ref.current!.secondsFromNow(60)),
        }),
      [P.logout]: (r) => {
        told = bodyOf(r)
        return jsonResponse(204, undefined)
      },
    })
    ref.current = s
    await s.store.exchange('vendor', { vendorId: 'v1' })

    expect(await s.store.logout('user')).toBeNull()

    expect(told).toEqual({ refreshToken: 'r1' })
    const snap = s.store.getSnapshot()
    expect(snap.sessions).toEqual({})
    expect(snap.stored.user).toBeUndefined()
    expect(s.tokens.data.size).toBe(0)
  })

  it('still clears everything when the service does not accept it', async () => {
    const { s } = await loggedIn({
      [P.logout]: () => jsonResponse(500, undefined),
    })

    const problem = await s.store.logout('user')

    expect(problem).toContain('The service did not accept the logout')
    expect(s.store.getSnapshot().sessions.user).toBeUndefined()
    expect(s.tokens.data.has('local:user')).toBe(false)
  })
})

describe('AuthStore static and basic profiles', () => {
  const environment = (): Environment => ({
    ...orderlynLocal(),
    auth: [
      {
        kind: 'static',
        id: 'key',
        name: 'API key',
        headerName: 'X-Api-Key',
        scheme: '',
      },
      { kind: 'basic', id: 'basic', name: 'Basic', username: 'ünï' },
    ],
  })

  it('keeps a pasted value in the keychain and sends it as configured', async () => {
    const s = await setup({}, {}, environment())

    expect(await s.store.setSecret('key', 'abc123')).toBeNull()

    expect(s.tokens.data.get('local:key')).toBe('abc123')
    expect(await s.store.authorizationFor('key')).toEqual({
      name: 'X-Api-Key',
      value: 'abc123',
    })
    expect(JSON.stringify(s.store.getSnapshot())).not.toContain('abc123')
  })

  it('sends basic credentials, UTF-8 encoded', async () => {
    const s = await setup({}, {}, environment())
    await s.store.setSecret('basic', 'pässword')

    const header = await s.store.authorizationFor('basic')

    const decoded = new TextDecoder().decode(
      Uint8Array.from(atob(header!.value.replace('Basic ', '')), (c) =>
        c.charCodeAt(0),
      ),
    )
    expect(header?.name).toBe('Authorization')
    expect(decoded).toBe('ünï:pässword')
  })

  it('finds a value from an earlier run when the environment is chosen', async () => {
    const s = await setup({}, { 'local:key': 'old' }, environment())
    expect(s.store.getSnapshot().stored.key).toBe(true)
    expect((await s.store.authorizationFor('key'))?.value).toBe('old')
  })

  it('removes it again', async () => {
    const s = await setup({}, {}, environment())
    await s.store.setSecret('key', 'abc')
    await s.store.clearSecret('key')
    expect(await s.store.authorizationFor('key')).toBeUndefined()
    expect(s.tokens.data.size).toBe(0)
  })

  it('refuses an empty value and a profile that takes none', async () => {
    const s = await setup({}, {}, environment())
    expect(await s.store.setSecret('key', '')).toBe('Enter a value first')
    expect(await orderlynStore().setSecret('user', 'x')).toBe(
      'This profile does not take a pasted secret',
    )
  })

  function orderlynStore() {
    return new AuthStore({
      send: () => Promise.reject(new Error('unused')),
      tokens: memoryTokens().api,
    })
  }
})

describe('AuthStore environments', () => {
  it('starts from nothing when another environment is chosen', async () => {
    const { s } = await loggedIn()
    expect(s.store.getSnapshot().sessions.user).toBeDefined()

    await s.store.setEnvironment({ ...orderlynLocal(), id: 'other' })

    expect(s.store.getSnapshot().sessions).toEqual({})
    expect(s.store.getSnapshot().environmentId).toBe('other')
  })

  it('keeps the sessions of profiles that did not change when the environment is edited', async () => {
    const { s } = await loggedIn()
    const edited = orderlynLocal()
    edited.name = 'Renamed'

    await s.store.setEnvironment(edited)

    expect(s.store.getSnapshot().sessions.user).toBeDefined()
  })

  it('reloads a profile that changed from its refresh token, and drops what depends on it', async () => {
    const ref: { current?: Setup } = {}
    const { s, state } = await loggedIn({
      [P.vendor]: () =>
        jsonResponse(200, {
          access_token: access(ref.current!.secondsFromNow(60)),
        }),
    })
    ref.current = s
    await s.store.exchange('vendor', { vendorId: 'v1' })
    const edited = orderlynLocal()
    const user = edited.auth[0]
    if (user.kind !== 'login') throw new Error('preset changed')
    user.login = { ...user.login, path: '/other/login' }

    await s.store.setEnvironment(edited)

    expect(state.refreshes).toBe(1)
    expect(s.store.getSnapshot().sessions.user).toBeDefined()
    expect(s.store.getSnapshot().sessions.vendor).toBeUndefined()
  })

  it('drops a session when the host of its service changes', async () => {
    const { s } = await loggedIn({
      [P.refresh]: () => jsonResponse(401, { status: 401, title: 'no' }),
    })
    const edited = orderlynLocal()
    edited.services = edited.services.map((svc) =>
      svc.id === 'auth' ? { ...svc, baseUrl: 'https://elsewhere.test' } : svc,
    )

    await s.store.setEnvironment(edited)

    expect(s.store.getSnapshot().sessions.user).toBeUndefined()
  })

  it('ignores an answer that arrives after the environment was switched', async () => {
    let release: (() => void) | undefined
    const s = await setup({
      [P.login]: () =>
        jsonResponse(200, { access_token: 'a.b.c', refresh_token: 'r' }),
    })
    const slow = new AuthStore({
      tokens: s.tokens.api,
      send: () =>
        new Promise((resolve) => {
          release = () =>
            resolve(
              jsonResponse(200, { access_token: 'late', refresh_token: 'r' }),
            )
        }),
    })
    await slow.setEnvironment(orderlynLocal())
    const pending = slow.login('user', { email: 'a', password: 'b' })
    await slow.setEnvironment({ ...orderlynLocal(), id: 'other' })
    release?.()
    await pending

    expect(slow.getSnapshot().sessions.user).toBeUndefined()
  })
})

describe('sessionExpired', () => {
  it('names the profile and what to do', () => {
    const [user, vendor] = orderlynLocal().auth
    expect(sessionExpired(user)).toBe('User session expired, log in again')
    expect(sessionExpired(vendor)).toBe('Vendor session expired, open it again')
  })
})
