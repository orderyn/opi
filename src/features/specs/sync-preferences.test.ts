import { describe, expect, it } from 'vitest'
import { storedSyncPreferences } from './sync-preferences'

function fakeStorage(initial?: string) {
  let value = initial
  return {
    getItem: () => value ?? null,
    setItem: (_key: string, next: string) => void (value = next),
    read: () => value,
  }
}

describe('storedSyncPreferences', () => {
  it('starts empty', () => {
    expect(storedSyncPreferences(fakeStorage()).getOff('local')).toEqual([])
  })

  it('keeps the switched-off services per environment', () => {
    const storage = fakeStorage()
    const preferences = storedSyncPreferences(storage)

    preferences.setOff('local', ['auth', 'product'])
    preferences.setOff('vps', ['auth'])

    expect(preferences.getOff('local')).toEqual(['auth', 'product'])
    expect(preferences.getOff('vps')).toEqual(['auth'])
    expect(storedSyncPreferences(storage).getOff('local')).toEqual([
      'auth',
      'product',
    ])
  })

  it('forgets an environment once nothing is switched off', () => {
    const storage = fakeStorage()
    const preferences = storedSyncPreferences(storage)
    preferences.setOff('local', ['auth'])

    preferences.setOff('local', [])

    expect(storage.read()).toBe('{}')
  })

  it('survives damaged storage', () => {
    for (const bad of ['{oops', '[1]', '"x"', '{"local":"auth"}']) {
      expect(storedSyncPreferences(fakeStorage(bad)).getOff('local')).toEqual(
        [],
      )
    }
    expect(
      storedSyncPreferences(fakeStorage('{"local":["a",1,null]}')).getOff(
        'local',
      ),
    ).toEqual(['a'])
  })

  it('does not fail when the storage refuses a write', () => {
    const preferences = storedSyncPreferences({
      getItem: () => null,
      setItem: () => {
        throw new Error('full')
      },
    })
    expect(() => preferences.setOff('local', ['auth'])).not.toThrow()
  })
})
