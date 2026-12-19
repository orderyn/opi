import { describe, expect, it } from 'vitest'
import {
  PUBKEY_PLACEHOLDER,
  checkVersions,
  compareSemver,
  pubkeyProblem,
  readVersion,
  writeVersion,
} from './versioning'

const cargo = `[package]
name = "opi"
version = "0.1.0"
edition = "2021"

[dependencies]
tauri = { version = "2", features = [] }
`

describe('readVersion and writeVersion', () => {
  it('finds the package version in Cargo.toml, not a dependency version', () => {
    expect(readVersion('Cargo.toml', cargo)).toBe('0.1.0')
    const next = writeVersion('Cargo.toml', cargo, '0.2.0')
    expect(next).toBe(cargo.replace('0.1.0', '0.2.0'))
    expect(next).toContain('tauri = { version = "2"')
  })

  it('changes only the version in the JSON files', () => {
    const pkg =
      '{\n  "name": "opi",\n  "version": "0.1.0",\n  "private": true\n}\n'
    expect(writeVersion('package.json', pkg, '1.2.3')).toBe(
      pkg.replace('0.1.0', '1.2.3'),
    )
    const conf =
      '{ "productName": "Opi", "version": "0.1.0", "identifier": "x" }'
    expect(readVersion('tauri.conf.json', conf)).toBe('0.1.0')
  })

  it('refuses a file without a version', () => {
    expect(() => writeVersion('Cargo.toml', '[package]\n', '1.0.0')).toThrow(
      'no version',
    )
    expect(readVersion('package.json', '{}')).toBeNull()
  })
})

describe('compareSemver', () => {
  it('orders numerically, not as text', () => {
    expect(compareSemver('0.1.10', '0.1.9')).toBeGreaterThan(0)
    expect(compareSemver('1.0.0', '0.99.99')).toBeGreaterThan(0)
    expect(compareSemver('0.1.0', '0.1.0')).toBe(0)
    expect(compareSemver('0.0.9', '0.1.0')).toBeLessThan(0)
  })
})

describe('checkVersions', () => {
  const same = {
    'package.json': '0.1.1',
    'tauri.conf.json': '0.1.1',
    'Cargo.toml': '0.1.1',
  }

  it('accepts a tag that matches all three files', () => {
    expect(checkVersions('v0.1.1', same)).toEqual([])
  })

  it('names every file that differs from the tag', () => {
    expect(
      checkVersions('v0.1.1', {
        ...same,
        'Cargo.toml': '0.1.0',
        'package.json': null,
      }),
    ).toEqual([
      'package.json says nothing, the tag says 0.1.1.',
      'src-tauri/Cargo.toml says 0.1.0, the tag says 0.1.1.',
    ])
  })

  it('rejects a tag that is not a version', () => {
    expect(checkVersions('release-1', same)).toHaveLength(1)
    expect(checkVersions('0.1.1', same)).toHaveLength(1)
    expect(checkVersions('v0.1', same)).toHaveLength(1)
  })
})

describe('pubkeyProblem', () => {
  it('complains about the placeholder and a missing key, not about a real one', () => {
    expect(
      pubkeyProblem(
        `{"plugins":{"updater":{"pubkey":"${PUBKEY_PLACEHOLDER}"}}}`,
      ),
    ).toContain('not set')
    expect(pubkeyProblem('{}')).toContain('not set')
    expect(
      pubkeyProblem('{"plugins":{"updater":{"pubkey":"dW50cnVzdGVk"}}}'),
    ).toBeNull()
  })
})
