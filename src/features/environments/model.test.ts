import { describe, expect, it } from 'vitest'
import { LOCAL_ENVIRONMENT, authService, joinUrl, specUrl } from './model'
import type { Environment } from './model'

describe('LOCAL_ENVIRONMENT', () => {
  it('has the five services behind Caddy', () => {
    expect(LOCAL_ENVIRONMENT.services.map((s) => s.baseUrl)).toEqual([
      'https://orderlyn.auth.localhost',
      'https://orderlyn.product.localhost',
      'https://orderlyn.inventory.localhost',
      'https://orderlyn.notification.localhost',
      'https://orderlyn.storage.localhost',
    ])
  })

  it('polls every 5 seconds and logs in through auth', () => {
    expect(LOCAL_ENVIRONMENT.pollIntervalSeconds).toBe(5)
    expect(authService(LOCAL_ENVIRONMENT).id).toBe('auth')
  })
})

describe('joinUrl', () => {
  it('puts exactly one slash between base and path', () => {
    expect(joinUrl('https://a.test', '/x')).toBe('https://a.test/x')
    expect(joinUrl('https://a.test/', 'x')).toBe('https://a.test/x')
    expect(joinUrl('https://a.test//', '//x')).toBe('https://a.test/x')
  })
})

describe('specUrl', () => {
  it('is the base URL plus the spec path', () => {
    expect(specUrl(authService(LOCAL_ENVIRONMENT))).toBe(
      'https://orderlyn.auth.localhost/v3/api-docs',
    )
  })
})

describe('authService', () => {
  it('fails clearly when the auth service is missing', () => {
    const broken: Environment = { ...LOCAL_ENVIRONMENT, authServiceId: 'nope' }
    expect(() => authService(broken)).toThrow(/no service 'nope'/)
  })
})
