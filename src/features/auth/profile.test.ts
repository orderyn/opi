import { describe, expect, it } from 'vitest'
import {
  fillTemplate,
  headerValue,
  inputFields,
  isSecretField,
  pickJson,
  templateFields,
} from './profile'

describe('pickJson', () => {
  const json = { access_token: 'a', data: { token: 't', list: [{ id: 7 }] } }

  it('reads plain, nested and indexed paths', () => {
    expect(pickJson(json, 'access_token')).toBe('a')
    expect(pickJson(json, 'data.token')).toBe('t')
    expect(pickJson(json, 'data.list[0].id')).toBe(7)
  })

  it('tries alternatives in order', () => {
    expect(pickJson({ accessToken: 'c' }, 'access_token|accessToken')).toBe('c')
    expect(pickJson(json, 'nope|access_token')).toBe('a')
  })

  it('gives undefined for anything missing', () => {
    expect(pickJson(json, 'x.y')).toBeUndefined()
    expect(pickJson(json, '')).toBeUndefined()
    expect(pickJson('text', 'a')).toBeUndefined()
    expect(pickJson({ a: null }, 'a')).toBeUndefined()
  })
})

describe('templates', () => {
  it('lists each placeholder once', () => {
    expect(
      templateFields('{"a":"{{email}}","b":"{{ password }}","c":"{{email}}"}'),
    ).toEqual(['email', 'password'])
  })

  it('fills values escaped for a JSON string', () => {
    const body = fillTemplate('{"p":"{{password}}"}', { password: 'a"b\\c\nd' })
    expect(JSON.parse(body)).toEqual({ p: 'a"b\\c\nd' })
  })

  it('fills a missing value with nothing', () => {
    expect(fillTemplate('{"a":"{{x}}"}', {})).toBe('{"a":""}')
  })

  it('does not ask the user for the refresh token', () => {
    expect(
      inputFields({
        path: '/x',
        body: '{"r":"{{refreshToken}}","v":"{{vendorId}}"}',
      }),
    ).toEqual(['vendorId'])
  })

  it('treats password-like fields as secret', () => {
    expect(isSecretField('rawPassword')).toBe(true)
    expect(isSecretField('apiKey')).toBe(true)
    expect(isSecretField('email')).toBe(false)
  })
})

describe('headerValue', () => {
  it('adds the scheme, or sends the bare value when there is none', () => {
    expect(
      headerValue({ headerName: 'Authorization', scheme: 'Bearer' }, 'x'),
    ).toBe('Bearer x')
    expect(headerValue({ headerName: 'X-Api-Key', scheme: '' }, 'x')).toBe('x')
  })
})
