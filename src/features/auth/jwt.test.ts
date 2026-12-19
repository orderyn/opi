import { describe, expect, it } from 'vitest'
import { decodeJwt } from './jwt'
import { fakeJwt as token } from './test-helpers'

describe('decodeJwt', () => {
  it('reads subject, audience, expiry and roles', () => {
    const claims = decodeJwt(
      token({
        sub: 'u1',
        aud: 'orderlyn-api',
        exp: 2000,
        roles: ['ADMIN', 'USER'],
      }),
    )
    expect(claims).toMatchObject({
      sub: 'u1',
      aud: ['orderlyn-api'],
      exp: 2000,
      roles: ['ADMIN', 'USER'],
    })
  })

  it('accepts an audience list and falls back to scope', () => {
    const claims = decodeJwt(token({ aud: ['a', 'b'], scope: 'read write' }))
    expect(claims?.aud).toEqual(['a', 'b'])
    expect(claims?.roles).toEqual(['read', 'write'])
  })

  it('decodes non-ASCII text in claims', () => {
    expect(decodeJwt(token({ sub: 'Đặng' }))?.sub).toBe('Đặng')
  })

  it('returns null for anything that is not a JWT', () => {
    expect(decodeJwt('')).toBeNull()
    expect(decodeJwt('a.b')).toBeNull()
    expect(decodeJwt('a.!!!.c')).toBeNull()
    expect(decodeJwt(token([1, 2]))).toBeNull()
  })
})
