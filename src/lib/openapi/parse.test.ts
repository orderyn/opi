import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { SpecParseError, parseSpec } from './parse'
import { stableStringify } from './stable-json'

const authSpec = readFileSync(
  'src/test/fixtures/auth-service.openapi.json',
  'utf8',
)

describe('parseSpec on the real auth-service spec (springdoc, OpenAPI 3.1)', () => {
  it('reads every operation with its method, path, tag and operationId', async () => {
    const spec = await parseSpec(authSpec)

    expect(spec.openapi).toMatch(/^3\.1/)
    expect(spec.operations).toHaveLength(46)

    const updateRole = spec.operations.find(
      (o) => o.operationId === 'updateRole',
    )
    expect(updateRole).toMatchObject({
      key: 'PUT /api/v1/auth/admin/roles/{roleId}',
      method: 'PUT',
      path: '/api/v1/auth/admin/roles/{roleId}',
      tags: ['admin-role-controller'],
    })
  })

  it('resolves $refs: the request body schema is inline, not a pointer', async () => {
    const spec = await parseSpec(authSpec)
    const updateRole = spec.operations.find(
      (o) => o.operationId === 'updateRole',
    )!

    expect(JSON.stringify(updateRole.requestBody)).not.toContain('$ref')
    expect(updateRole.signature).not.toContain('$ref')
    expect(updateRole.signature).toContain('"properties"')
  })

  it('keeps the path parameters of an operation', async () => {
    const spec = await parseSpec(authSpec)
    const updateRole = spec.operations.find(
      (o) => o.operationId === 'updateRole',
    )!

    expect(updateRole.parameters).toEqual([
      expect.objectContaining({ name: 'roleId', in: 'path', required: true }),
    ])
  })

  it('gives the same signatures when the keys are in another order', async () => {
    const reordered = JSON.stringify(JSON.parse(authSpec), (_k, v: unknown) =>
      v && typeof v === 'object' && !Array.isArray(v)
        ? Object.fromEntries(Object.entries(v).reverse())
        : v,
    )

    const a = await parseSpec(authSpec)
    const b = await parseSpec(reordered)

    expect(b.operations.map((o) => o.signature)).toEqual(
      b.operations.map(
        (_, i) =>
          a.operations.find((o) => o.key === b.operations[i].key)!.signature,
      ),
    )
  })
})

describe('parseSpec on other input', () => {
  it('accepts a valid spec with no operations (product-service today)', async () => {
    const spec = await parseSpec(
      '{"openapi":"3.1.0","info":{"title":"OpenAPI definition","version":"v0"},"paths":{},"components":{}}',
    )
    expect(spec.operations).toEqual([])
  })

  it('merges path-level parameters, the operation winning', async () => {
    const spec = await parseSpec(
      JSON.stringify({
        openapi: '3.1.0',
        info: { title: 't', version: '1' },
        paths: {
          '/a/{id}': {
            parameters: [
              {
                name: 'id',
                in: 'path',
                required: true,
                schema: { type: 'string' },
              },
              { name: 'x', in: 'query', schema: { type: 'string' } },
            ],
            get: {
              parameters: [
                {
                  name: 'x',
                  in: 'query',
                  required: true,
                  schema: { type: 'integer' },
                },
              ],
              responses: {},
            },
          },
        },
      }),
    )
    expect(spec.operations[0].parameters).toEqual([
      expect.objectContaining({ name: 'id' }),
      expect.objectContaining({ name: 'x', required: true }),
    ])
  })

  it.each([
    ['<html>502 Bad Gateway</html>', /not JSON/],
    ['[1,2]', /not an OpenAPI document/],
    ['{"hello":1}', /no "openapi" version/],
    ['{"swagger":"2.0"}', /no "openapi" version/],
    ['{"openapi":"2.0"}', /Unsupported OpenAPI version 2.0/],
  ])('rejects %s', async (body, message) => {
    await expect(parseSpec(body)).rejects.toThrow(SpecParseError)
    await expect(parseSpec(body)).rejects.toThrow(message)
  })
})

describe('stableStringify', () => {
  it('ignores key order', () => {
    expect(stableStringify({ b: 1, a: { d: 1, c: 2 } })).toBe(
      stableStringify({ a: { c: 2, d: 1 }, b: 1 }),
    )
  })

  it('terminates on a cycle', () => {
    const node: Record<string, unknown> = { name: 'tree' }
    node.child = node
    expect(stableStringify(node)).toBe('{"child":"[circular]","name":"tree"}')
  })
})
