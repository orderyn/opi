import { describe, expect, it } from 'vitest'
import {
  emptyEnvironment,
  joinUrl,
  makeId,
  specUrl,
  validateEnvironment,
} from './model'
import type { Environment } from './model'
import { orderlynLocal } from './presets'

describe('urls', () => {
  it('joins a base URL and a path with exactly one slash', () => {
    expect(joinUrl('https://a.test', '/x')).toBe('https://a.test/x')
    expect(joinUrl('https://a.test/', 'x')).toBe('https://a.test/x')
    expect(joinUrl('https://a.test//', '//x')).toBe('https://a.test/x')
  })

  it('builds the spec url of a service', () => {
    const [auth] = orderlynLocal().services
    expect(specUrl(auth)).toBe('https://orderlyn.auth.localhost/v3/api-docs')
  })
})

describe('makeId', () => {
  it('makes a readable, file-safe id', () => {
    expect(makeId('My API (staging)', [])).toBe('my-api-staging')
    expect(makeId('Đăng nhập', [])).toBe('dang-nhap')
    expect(makeId('???', [])).toBe('item')
  })

  it('numbers an id that is taken', () => {
    expect(makeId('Local', ['local', 'local-2'])).toBe('local-3')
  })
})

describe('validateEnvironment', () => {
  it('accepts the Orderlyn preset and an empty environment', () => {
    expect(validateEnvironment(orderlynLocal())).toEqual([])
    expect(validateEnvironment(emptyEnvironment('Mine', []))).toEqual([])
  })

  const base = (): Environment => orderlynLocal()

  it('reports bad service settings', () => {
    const env = base()
    env.services[0] = { ...env.services[0], baseUrl: 'ftp://x', specPath: 'v3' }
    env.services[1] = { ...env.services[1], name: ' ' }
    const problems = validateEnvironment(env)
    expect(problems).toContain(
      'Service “auth-service” needs a base URL starting with http:// or https://.',
    )
    expect(problems).toContain(
      'The spec path of “auth-service” must start with /.',
    )
    expect(problems).toContain('A service needs a name.')
  })

  it('reports repeated ids and a missing name', () => {
    const env = base()
    env.name = ''
    env.services[1] = { ...env.services[1], id: 'auth' }
    const problems = validateEnvironment(env)
    expect(problems).toContain('The environment needs a name.')
    expect(problems.some((p) => p.includes('invalid or repeated id'))).toBe(
      true,
    )
  })

  it('checks that profiles point at real services and profiles', () => {
    const env = base()
    env.auth = env.auth.map((p) =>
      p.kind === 'login'
        ? { ...p, serviceId: 'ghost' }
        : p.kind === 'exchange'
          ? { ...p, from: 'ghost' }
          : p,
    )
    const problems = validateEnvironment(env)
    expect(problems).toContain(
      'Auth profile “User” points at a service that does not exist.',
    )
    expect(problems).toContain(
      'Auth profile “Vendor” uses a profile that does not exist.',
    )
  })

  it('finds an exchange that depends on itself', () => {
    const env = base()
    env.auth = env.auth.map((p) =>
      p.kind === 'exchange' ? { ...p, from: 'vendor' } : p,
    )
    expect(validateEnvironment(env)).toContain(
      'Auth profile “Vendor” depends on itself.',
    )
  })

  it('checks bodies are JSON once the placeholders are filled', () => {
    const env = base()
    env.auth = env.auth.map((p) =>
      p.kind === 'login' ? { ...p, login: { ...p.login, body: '{ "a": ' } } : p,
    )
    expect(validateEnvironment(env)).toContain(
      'A request body of “User” is not valid JSON.',
    )
  })

  it('wants a refresh path when there is a refresh request', () => {
    const env = base()
    env.auth = env.auth.map((p) =>
      p.kind === 'login' ? { ...p, tokens: { access: 'access_token' } } : p,
    )
    expect(validateEnvironment(env)).toContain(
      'Auth profile “User” has a refresh request but no path of the refresh token.',
    )
  })
})
