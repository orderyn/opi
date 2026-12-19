import { describe, expect, it } from 'vitest'
import { parseSpec } from '#/lib/openapi/parse'
import type { Environment } from '#/features/environments/model'
import { orderlynLocal } from '#/features/environments/presets'
import type { ServiceSpecState, SpecsSnapshot } from './store'
import { buildTree, matchesQuery } from './tree'

const env: Environment = {
  ...orderlynLocal(),
  services: orderlynLocal().services.slice(0, 3),
}

const specText = JSON.stringify({
  openapi: '3.1.0',
  info: { title: 't', version: '1' },
  paths: {
    '/api/v1/roles': {
      get: {
        operationId: 'listRoles',
        summary: 'List roles',
        tags: ['role-controller'],
        responses: {},
      },
      post: {
        operationId: 'createRole',
        summary: 'Create a role',
        tags: ['role-controller'],
        responses: {},
      },
    },
    '/api/v1/users/{id}': {
      delete: {
        operationId: 'deleteUser',
        tags: ['user-controller'],
        responses: {},
      },
    },
    '/api/v1/ping': { get: { operationId: 'ping', responses: {} } },
  },
})

async function snapshot(
  marks: SpecsSnapshot['marks'] = {},
): Promise<SpecsSnapshot> {
  const state = (
    id: string,
    spec: ServiceSpecState['spec'],
  ): ServiceSpecState => ({
    serviceId: id,
    status: spec ? 'live' : 'no-spec',
    spec,
    hash: null,
    lastSeenAt: null,
    message: null,
    autoSync: true,
  })
  return {
    environmentId: 'local',
    services: {
      auth: state('auth', await parseSpec(specText)),
      product: state('product', null),
      inventory: state('inventory', null),
    },
    marks,
    changes: [],
  }
}

describe('buildTree', () => {
  it('groups operations by tag, tags alphabetically, untagged last-named "untagged"', async () => {
    const tree = await buildTree(env, await snapshot(), '')

    expect(tree.map((s) => s.service.id)).toEqual([
      'auth',
      'product',
      'inventory',
    ])
    expect(tree[0].tags.map((t) => t.name)).toEqual([
      'role-controller',
      'untagged',
      'user-controller',
    ])
    expect(tree[0].tags[0].operations.map((o) => o.operation.key)).toEqual([
      'GET /api/v1/roles',
      'POST /api/v1/roles',
    ])
    expect(tree[0]).toMatchObject({ shown: 4, total: 4 })
  })

  it('keeps services without a spec when there is no query', async () => {
    const tree = buildTree(env, await snapshot(), '')
    expect(tree[1]).toMatchObject({ tags: [], shown: 0, total: 0 })
  })

  it('carries the session marks and flags the tag that holds one', async () => {
    const tree = buildTree(
      env,
      await snapshot({ auth: { 'POST /api/v1/roles': 'new' } }),
      '',
    )

    const roles = tree[0].tags.find((t) => t.name === 'role-controller')!
    expect(roles.marked).toBe(true)
    expect(roles.operations.map((o) => o.mark)).toEqual([undefined, 'new'])
    expect(tree[0].tags.find((t) => t.name === 'user-controller')!.marked).toBe(
      false,
    )
  })

  it('a query hides what does not match, tags and services included', async () => {
    const tree = buildTree(env, await snapshot(), 'role')

    expect(tree.map((s) => s.service.id)).toEqual(['auth'])
    expect(tree[0].tags.map((t) => t.name)).toEqual(['role-controller'])
    expect(tree[0]).toMatchObject({ shown: 2, total: 4 })
  })

  it('a query that matches nothing leaves an empty tree', async () => {
    expect(buildTree(env, await snapshot(), 'zzz')).toEqual([])
  })
})

describe('matchesQuery', () => {
  it('searches path, summary, operationId and method, any case, all words required', async () => {
    const spec = await parseSpec(specText)
    const op = spec.operations.find((o) => o.operationId === 'createRole')!

    expect(matchesQuery(op, '')).toBe(true)
    expect(matchesQuery(op, '/API/V1/roles')).toBe(true)
    expect(matchesQuery(op, 'create a')).toBe(true)
    expect(matchesQuery(op, 'createrole')).toBe(true)
    expect(matchesQuery(op, 'post roles')).toBe(true)
    expect(matchesQuery(op, 'get roles')).toBe(false)
    expect(matchesQuery(op, 'users')).toBe(false)
  })
})
