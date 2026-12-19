import { beforeEach, describe, expect, it, vi } from 'vitest'
import { specUrl } from '#/features/environments/model'
import type { Environment } from '#/features/environments/model'
import { orderlynLocal } from '#/features/environments/presets'
import { SpecStore } from './store'
import type { ChangeEvent } from './store'
import type { SyncPreferences } from './sync-preferences'
import { fakeSend, makeSpec, memoryCache, ok, status } from './test-helpers'

const env: Environment = {
  ...orderlynLocal(),
  services: orderlynLocal().services.filter((s) =>
    ['auth', 'product'].includes(s.id),
  ),
}
const AUTH = specUrl(env.services[0])
const PRODUCT = specUrl(env.services[1])

let now = 1_000
function setup(cached = {}, syncPreferences?: SyncPreferences) {
  const net = fakeSend()
  const disk = memoryCache(cached)
  const store = new SpecStore({
    send: net.send,
    cache: disk.cache,
    now: () => now,
    syncPreferences,
  })
  const events: ChangeEvent[] = []
  store.onChange((e) => events.push(e))
  return { net, disk, store, events }
}
function state(store: SpecStore, id: string) {
  const found = store.getSnapshot().services[id]
  if (!found) throw new Error(`no state for ${id}`)
  return found
}

beforeEach(() => {
  now = 1_000
})

describe('states', () => {
  it('a good spec is Live, with its operations', async () => {
    const { net, store } = setup()
    net.reply(AUTH, ok(makeSpec([{ path: '/a' }, { path: '/b' }])))

    await store.setEnvironment(env)

    expect(state(store, 'auth')).toMatchObject({
      status: 'live',
      lastSeenAt: 1_000,
    })
    expect(state(store, 'auth').spec?.operations).toHaveLength(2)
  })

  it('a 404 is No spec', async () => {
    const { store } = setup()
    await store.setEnvironment(env)
    expect(state(store, 'product')).toMatchObject({
      status: 'no-spec',
      spec: null,
    })
  })

  it('a refused connection is Offline', async () => {
    const { net, store } = setup()
    net.reply(AUTH, { kind: 'connect', message: 'connection refused' })

    await store.setEnvironment(env)

    expect(state(store, 'auth')).toMatchObject({
      status: 'offline',
      spec: null,
    })
    expect(state(store, 'auth').message).toContain('Service offline')
  })

  it('a gateway error (Caddy with the service down) is Offline, not Error', async () => {
    const { net, store } = setup()
    net.reply(AUTH, status(502, 'Bad Gateway'))

    await store.setEnvironment(env)

    expect(state(store, 'auth')).toMatchObject({
      status: 'offline',
      message: 'Gateway answered 502',
    })
  })

  it('a body that is not OpenAPI is Error with the reason', async () => {
    const { net, store } = setup()
    net.reply(AUTH, ok('<html>hello</html>'))

    await store.setEnvironment(env)

    expect(state(store, 'auth')).toMatchObject({
      status: 'error',
      message: 'The response is not JSON',
    })
  })

  it('any other HTTP failure is Error', async () => {
    const { net, store } = setup()
    net.reply(AUTH, status(500))

    await store.setEnvironment(env)

    expect(state(store, 'auth')).toMatchObject({
      status: 'error',
      message: 'HTTP 500',
    })
  })
})

describe('keeping the last good spec', () => {
  it('stays on screen, marked Offline with "stale since", when the service goes down', async () => {
    const { net, store } = setup()
    net.reply(AUTH, ok(makeSpec([{ path: '/a' }])))
    await store.setEnvironment(env)

    now = 5_000
    net.reply(AUTH, { kind: 'timeout', message: 'timed out' })
    await store.refresh('auth')

    expect(state(store, 'auth')).toMatchObject({
      status: 'offline',
      lastSeenAt: 1_000,
    })
    expect(state(store, 'auth').spec?.operations).toHaveLength(1)
  })

  it('stays on screen when a later response is broken', async () => {
    const { net, store } = setup()
    net.reply(AUTH, ok(makeSpec([{ path: '/a' }])))
    await store.setEnvironment(env)

    net.reply(AUTH, ok('{"openapi":"2.0"}'))
    await store.refresh('auth')

    expect(state(store, 'auth')).toMatchObject({ status: 'error' })
    expect(state(store, 'auth').spec?.operations).toHaveLength(1)
  })

  it('recovers to Live when the service comes back', async () => {
    const { net, store } = setup()
    net.reply(AUTH, { kind: 'connect', message: 'refused' })
    await store.setEnvironment(env)

    net.reply(AUTH, ok(makeSpec([{ path: '/a' }])))
    await store.refresh('auth')

    expect(state(store, 'auth')).toMatchObject({
      status: 'live',
      message: null,
    })
  })
})

describe('the cache', () => {
  it('shows the cached spec at start, stale, when the service is down', async () => {
    const { net, store } = setup({
      'local/auth': { fetchedAt: 500, body: makeSpec([{ path: '/old' }]) },
    })
    net.reply(AUTH, { kind: 'connect', message: 'refused' })

    await store.setEnvironment(env)

    expect(state(store, 'auth')).toMatchObject({
      status: 'offline',
      lastSeenAt: 500,
    })
    expect(state(store, 'auth').spec?.operations.map((o) => o.key)).toEqual([
      'GET /old',
    ])
  })

  it('is written when a spec changes, not on every poll', async () => {
    const { net, disk, store } = setup()
    net.reply(AUTH, ok(makeSpec([{ path: '/a' }])))
    await store.setEnvironment(env)
    expect(disk.writes).toEqual(['local/auth'])

    await store.refresh('auth')
    await store.refresh('auth')
    expect(disk.writes).toEqual(['local/auth'])

    net.reply(AUTH, ok(makeSpec([{ path: '/a' }, { path: '/b' }])))
    await store.refresh('auth')
    expect(disk.writes).toEqual(['local/auth', 'local/auth'])
    expect(
      JSON.parse(disk.entries.get('local/auth')!.body).paths,
    ).toHaveProperty('/b')
  })

  it('records when the spec was last good if the service then goes offline', async () => {
    const { net, disk, store } = setup()
    net.reply(AUTH, ok(makeSpec([{ path: '/a' }])))
    await store.setEnvironment(env)
    now = 2_000
    await store.refresh('auth')

    now = 3_000
    net.reply(AUTH, { kind: 'connect', message: 'refused' })
    await store.refresh('auth')

    expect(disk.entries.get('local/auth')!.fetchedAt).toBe(2_000)
  })
})

describe('change detection', () => {
  it('an unchanged body is not parsed again and raises nothing', async () => {
    const { net, store, events } = setup()
    const body = makeSpec([{ path: '/a' }])
    net.reply(AUTH, ok(body))
    await store.setEnvironment(env)
    const first = state(store, 'auth').spec

    await store.refresh('auth')

    expect(state(store, 'auth').spec).toBe(first)
    expect(events).toEqual([])
  })

  it('the first fetch with nothing before it raises no change', async () => {
    const { net, store, events } = setup()
    net.reply(AUTH, ok(makeSpec([{ path: '/a' }])))
    await store.setEnvironment(env)
    expect(events).toEqual([])
    expect(store.getSnapshot().marks).toEqual({})
  })

  it('a new, a changed and a removed operation raise one event and mark the tree', async () => {
    const { net, store, events } = setup()
    net.reply(
      AUTH,
      ok(
        makeSpec([
          { path: '/keep' },
          { path: '/gone' },
          { path: '/edit', method: 'post', body: 'a' },
        ]),
      ),
    )
    await store.setEnvironment(env)

    net.reply(
      AUTH,
      ok(
        makeSpec([
          { path: '/keep' },
          { path: '/edit', method: 'post', body: 'b' },
          { path: '/fresh' },
        ]),
      ),
    )
    await store.refresh('auth')

    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      serviceId: 'auth',
      serviceName: 'auth-service',
    })
    expect(events[0].diff.added.map((o) => o.key)).toEqual(['GET /fresh'])
    expect(events[0].diff.changed.map((o) => o.key)).toEqual(['POST /edit'])
    expect(events[0].diff.removed.map((o) => o.key)).toEqual(['GET /gone'])
    expect(store.getSnapshot().marks.auth).toEqual({
      'GET /fresh': 'new',
      'POST /edit': 'changed',
    })
    expect(store.getSnapshot().changes).toHaveLength(1)
  })

  it('an operation that is new and then edited stays "new"; a removed one loses its mark', async () => {
    const { net, store } = setup()
    net.reply(AUTH, ok(makeSpec([{ path: '/a' }])))
    await store.setEnvironment(env)
    net.reply(AUTH, ok(makeSpec([{ path: '/a' }, { path: '/n', body: 'x' }])))
    await store.refresh('auth')

    net.reply(AUTH, ok(makeSpec([{ path: '/a' }, { path: '/n', body: 'y' }])))
    await store.refresh('auth')
    expect(store.getSnapshot().marks.auth?.['GET /n']).toBe('new')

    net.reply(AUTH, ok(makeSpec([{ path: '/a' }])))
    await store.refresh('auth')
    expect(store.getSnapshot().marks.auth?.['GET /n']).toBeUndefined()
  })

  it('a spec that changed while Opi was closed is reported against the cached one', async () => {
    const { net, store, events } = setup({
      'local/auth': { fetchedAt: 500, body: makeSpec([{ path: '/a' }]) },
    })
    net.reply(AUTH, ok(makeSpec([{ path: '/a' }, { path: '/b' }])))

    await store.setEnvironment(env)

    expect(events).toHaveLength(1)
    expect(events[0].diff.added.map((o) => o.key)).toEqual(['GET /b'])
  })
})

describe('fetching', () => {
  it('a refresh that arrives while one is running joins it', async () => {
    const { net, store } = setup()
    net.reply(AUTH, ok(makeSpec([{ path: '/a' }])))
    await store.setEnvironment(env)
    net.calls.length = 0

    await Promise.all([
      store.refresh('auth'),
      store.refresh('auth'),
      store.refresh('auth'),
    ])

    expect(net.calls).toEqual([AUTH])
  })

  it('refreshAll asks every service of the environment', async () => {
    const { net, store } = setup()
    await store.setEnvironment(env)
    net.calls.length = 0

    await store.refreshAll()

    expect(net.calls.sort()).toEqual([AUTH, PRODUCT].sort())
  })

  it('an answer for an environment that is no longer active is dropped', async () => {
    const net = fakeSend()
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const slowSend: typeof net.send = async (request) => {
      await gate
      return net.send(request)
    }
    const store = new SpecStore({
      send: slowSend,
      cache: memoryCache().cache,
      now: () => now,
    })
    net.reply(AUTH, ok(makeSpec([{ path: '/old-env' }])))
    const first = store.setEnvironment(env)

    const other: Environment = {
      ...env,
      id: 'vps',
      name: 'VPS',
      services: [env.services[0]],
    }
    const second = store.setEnvironment(other)
    net.reply(AUTH, ok(makeSpec([{ path: '/new-env' }])))
    release()
    await Promise.all([first, second])

    expect(store.getSnapshot().environmentId).toBe('vps')
    expect(state(store, 'auth').spec?.operations.map((o) => o.key)).toEqual([
      'GET /new-env',
    ])
  })

  it('notifies subscribers when the state changes', async () => {
    const { net, store } = setup()
    net.reply(AUTH, ok(makeSpec([{ path: '/a' }])))
    const listener = vi.fn()
    store.subscribe(listener)

    await store.setEnvironment(env)

    expect(listener).toHaveBeenCalled()
  })
})

describe('auto-sync per service', () => {
  function memoryPreferences(off: string[] = []) {
    const saved: Record<string, string[]> = { [env.id]: off }
    const preferences: SyncPreferences = {
      getOff: (id) => saved[id] ?? [],
      setOff: (id, ids) => void (saved[id] = ids),
    }
    return { preferences, saved }
  }

  it('is on for every service by default', async () => {
    const { store } = setup()
    await store.setEnvironment(env)
    expect(state(store, 'auth').autoSync).toBe(true)
    expect(state(store, 'product').autoSync).toBe(true)
  })

  it('a service that is switched off is skipped at the start and by the timer, but not by the refresh button', async () => {
    const { net, store } = setup({}, memoryPreferences(['product']).preferences)
    net.reply(AUTH, ok(makeSpec([{ path: '/a' }])))

    await store.setEnvironment(env)
    expect(net.calls).toEqual([AUTH])
    expect(state(store, 'product')).toMatchObject({
      autoSync: false,
      status: 'loading',
    })

    net.calls.length = 0
    await store.pollAll()
    expect(net.calls).toEqual([AUTH])

    net.calls.length = 0
    await store.refreshAll()
    expect(net.calls.sort()).toEqual([AUTH, PRODUCT].sort())
  })

  it('switching it off stops the polling of that service and keeps the spec shown', async () => {
    const { preferences, saved } = memoryPreferences()
    const { net, store } = setup({}, preferences)
    net.reply(AUTH, ok(makeSpec([{ path: '/a' }])))
    await store.setEnvironment(env)
    net.calls.length = 0

    store.setAutoSync('auth', false)
    await store.pollAll()

    expect(net.calls).toEqual([PRODUCT])
    expect(state(store, 'auth')).toMatchObject({
      autoSync: false,
      status: 'live',
    })
    expect(state(store, 'auth').spec?.operations).toHaveLength(1)
    expect(saved[env.id]).toEqual(['auth'])
  })

  it('switching it on remembers that and fetches the service straight away', async () => {
    const { preferences, saved } = memoryPreferences(['auth'])
    const { net, store } = setup({}, preferences)
    net.reply(AUTH, ok(makeSpec([{ path: '/a' }])))
    await store.setEnvironment(env)
    net.calls.length = 0

    store.setAutoSync('auth', true)
    await store.refresh('auth')

    expect(net.calls).toEqual([AUTH])
    expect(state(store, 'auth')).toMatchObject({
      autoSync: true,
      status: 'live',
    })
    expect(saved[env.id]).toEqual([])
  })

  it('ignores a service that is not in the environment, and stored ids that no longer exist', async () => {
    const { preferences, saved } = memoryPreferences(['gone'])
    const { store } = setup({}, preferences)
    await store.setEnvironment(env)

    store.setAutoSync('nope', false)
    store.setAutoSync('auth', false)

    expect(saved[env.id]).toEqual(['auth'])
  })

  it('asking for what is already set does nothing', async () => {
    const { preferences } = memoryPreferences()
    const setOff = vi.spyOn(preferences, 'setOff')
    const { store } = setup({}, preferences)
    await store.setEnvironment(env)

    store.setAutoSync('auth', true)

    expect(setOff).not.toHaveBeenCalled()
  })
})
