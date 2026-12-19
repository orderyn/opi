import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { orderlynLocal } from '#/features/environments/presets'
import { parseSpec } from '#/lib/openapi/parse'
import { missingAuthPaths } from './paths'

const fixture = readFileSync(
  'src/test/fixtures/auth-service.openapi.json',
  'utf8',
)

describe('missingAuthPaths', () => {
  it('finds every path of the Orderlyn preset in the real auth-service spec', async () => {
    const spec = await parseSpec(fixture)
    expect(
      missingAuthPaths(orderlynLocal(), { auth: spec.operations }),
    ).toEqual([])
  })

  it('names the paths the spec does not have', async () => {
    const spec = await parseSpec(fixture)
    const env = orderlynLocal()
    const user = env.auth[0]
    if (user.kind !== 'login' || !user.refresh)
      throw new Error('preset changed')
    user.refresh = { ...user.refresh, path: '/v1/auth/refresh' }
    expect(missingAuthPaths(env, { auth: spec.operations })).toEqual([
      'User, refresh (POST /v1/auth/refresh)',
    ])
  })

  it('reports nothing for a service whose spec is not loaded', () => {
    expect(missingAuthPaths(orderlynLocal(), {})).toEqual([])
  })
})
