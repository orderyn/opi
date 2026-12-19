import { describe, expect, it } from 'vitest'
import { formatCountdown } from './format'

describe('formatCountdown', () => {
  it('shows minutes and seconds, and hours when there are some', () => {
    expect(formatCountdown(252_000)).toBe('4:12')
    expect(formatCountdown(9_000)).toBe('0:09')
    expect(formatCountdown(3_725_000)).toBe('1:02:05')
  })

  it('says expired at or below zero', () => {
    expect(formatCountdown(0)).toBe('expired')
    expect(formatCountdown(-5)).toBe('expired')
  })
})
