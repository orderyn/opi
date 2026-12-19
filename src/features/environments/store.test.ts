import { describe, expect, it } from 'vitest'
import { memoryTokens } from '#/features/auth/test-helpers'
import type { AppDataFile } from '#/lib/tauri'
import { emptyEnvironment } from './model'
import { orderlynLocal } from './presets'
import { EnvironmentStore } from './store'

function memoryFile(initial: string | null = null) {
  const state = { content: initial }
  const file: AppDataFile = {
    read: () => Promise.resolve(state.content),
    write: (content) => {
      state.content = content
      return Promise.resolve()
    },
  }
  return { file, state }
}

function setup(
  initial: string | null = null,
  keychain: Record<string, string> = {},
) {
  const mem = memoryFile(initial)
  const tokens = memoryTokens(keychain)
  return { mem, tokens, store: new EnvironmentStore(mem.file, tokens.api) }
}

describe('EnvironmentStore', () => {
  it('starts empty when there is no file, or a damaged one', async () => {
    for (const content of [null, '{oops', '{"environments":"x"}']) {
      const { store } = setup(content)
      await store.load()
      expect(store.getSnapshot()).toEqual({
        environments: [],
        activeId: null,
        loaded: true,
      })
    }
  })

  it('saves environments, makes the first one active, and reloads them', async () => {
    const a = setup()
    await a.store.load()
    await a.store.save(orderlynLocal())
    await a.store.save(emptyEnvironment('Staging', ['local']))
    expect(a.store.getSnapshot().activeId).toBe('local')

    await a.store.setActive('staging')
    const b = new EnvironmentStore(a.mem.file, a.tokens.api)
    await b.load()
    expect(b.getSnapshot().environments.map((e) => e.id)).toEqual([
      'local',
      'staging',
    ])
    expect(b.active?.id).toBe('staging')
  })

  it('replaces an environment with the same id', async () => {
    const { store } = setup()
    await store.load()
    await store.save(orderlynLocal())
    await store.save({ ...orderlynLocal(), name: 'Renamed' })
    expect(store.getSnapshot().environments).toHaveLength(1)
    expect(store.active?.name).toBe('Renamed')
  })

  it('refuses an invalid environment and says why', async () => {
    const { store } = setup()
    await store.load()
    await expect(store.save({ ...orderlynLocal(), name: '' })).rejects.toThrow(
      'The environment needs a name.',
    )
    expect(store.getSnapshot().environments).toEqual([])
  })

  it('does not activate an id that does not exist', async () => {
    const { store } = setup()
    await store.load()
    await store.save(orderlynLocal())
    await store.setActive('nope')
    expect(store.getSnapshot().activeId).toBe('local')
  })

  it('removes an environment, moves the active one, and clears its keychain entries', async () => {
    const { store, tokens } = setup(null, {
      'local:user': 'r1',
      'local:vendor': 'x',
      'other:user': 'keep',
    })
    await store.load()
    await store.save(orderlynLocal())
    await store.save(emptyEnvironment('Other', ['local']))

    await store.remove('local')

    expect(store.getSnapshot().environments.map((e) => e.id)).toEqual(['other'])
    expect(store.getSnapshot().activeId).toBe('other')
    expect([...tokens.data.keys()]).toEqual(['other:user'])
  })

  it('clears the secret of a profile that was deleted from an environment', async () => {
    const { store, tokens } = setup(null, {
      'local:user': 'r1',
      'local:vendor': 'v',
    })
    await store.load()
    await store.save(orderlynLocal())
    const env = orderlynLocal()
    await store.save({
      ...env,
      auth: env.auth.filter((p) => p.id !== 'vendor'),
    })
    expect([...tokens.data.keys()]).toEqual(['local:user'])
  })

  it('ignores entries that are not environments', async () => {
    const { store } = setup(
      JSON.stringify({
        environments: [{ nope: 1 }, orderlynLocal()],
        activeId: 'gone',
      }),
    )
    await store.load()
    expect(store.getSnapshot().environments.map((e) => e.id)).toEqual(['local'])
    expect(store.getSnapshot().activeId).toBe('local')
  })
})

describe('secrets that stop meaning what they did', () => {
  it('drops the keychain entry of a profile that changed kind', async () => {
    const { store, tokens } = setup(null, { 'local:user': 'pasted-key' })
    await store.load()
    await store.save(orderlynLocal())
    const env = orderlynLocal()
    await store.save({
      ...env,
      auth: [
        {
          kind: 'static',
          id: 'user',
          name: 'User',
          headerName: 'X-Key',
          scheme: '',
        },
        ...env.auth.slice(1),
      ],
    })
    expect(tokens.data.has('local:user')).toBe(false)
  })

  it('drops the refresh token of a login whose service moved to another host', async () => {
    const { store, tokens } = setup(null, { 'local:user': 'r1' })
    await store.load()
    await store.save(orderlynLocal())
    const env = orderlynLocal()
    await store.save({
      ...env,
      services: env.services.map((s) =>
        s.id === 'auth' ? { ...s, baseUrl: 'https://elsewhere.test' } : s,
      ),
    })
    expect(tokens.data.has('local:user')).toBe(false)
  })

  it('keeps entries when only a name or an unrelated service changes', async () => {
    const { store, tokens } = setup(null, { 'local:user': 'r1' })
    await store.load()
    await store.save(orderlynLocal())
    const env = orderlynLocal()
    await store.save({
      ...env,
      name: 'Renamed',
      services: env.services.map((s) =>
        s.id === 'product' ? { ...s, baseUrl: 'https://p.test' } : s,
      ),
    })
    expect(tokens.data.get('local:user')).toBe('r1')
  })
})
