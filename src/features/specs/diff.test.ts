import { describe, expect, it } from 'vitest'
import { parseSpec } from '#/lib/openapi/parse'
import { diffSpecs, isEmptyDiff, summarizeDiff } from './diff'
import { makeSpec } from './test-helpers'

const parse = (ops: Parameters<typeof makeSpec>[0]) => parseSpec(makeSpec(ops))

describe('diffSpecs', () => {
  it('finds added, removed and changed operations by method + path', async () => {
    const before = await parse([
      { path: '/a' },
      { path: '/b' },
      { path: '/c', method: 'post', body: 'name' },
    ])
    const after = await parse([
      { path: '/a' },
      { path: '/c', method: 'post', body: 'title' },
      { path: '/d' },
    ])

    const diff = diffSpecs(before, after)

    expect(diff.added.map((o) => o.key)).toEqual(['GET /d'])
    expect(diff.removed.map((o) => o.key)).toEqual(['GET /b'])
    expect(diff.changed.map((o) => o.key)).toEqual(['POST /c'])
  })

  it('treats the same method on another path, or another method on the same path, as different operations', async () => {
    const before = await parse([{ path: '/a' }])
    const after = await parse([{ path: '/a', method: 'post' }])

    const diff = diffSpecs(before, after)

    expect(diff.added.map((o) => o.key)).toEqual(['POST /a'])
    expect(diff.removed.map((o) => o.key)).toEqual(['GET /a'])
  })

  it('reports nothing for an identical spec', async () => {
    const spec = await parse([{ path: '/a' }, { path: '/b', body: 'x' }])
    expect(isEmptyDiff(diffSpecs(spec, spec))).toBe(true)
  })

  it('reports nothing when only the key order differs', async () => {
    const text = makeSpec([{ path: '/a', method: 'post', body: 'x' }])
    const reordered = JSON.stringify(JSON.parse(text), (_k, v: unknown) =>
      v && typeof v === 'object' && !Array.isArray(v)
        ? Object.fromEntries(Object.entries(v).reverse())
        : v,
    )

    const diff = diffSpecs(await parseSpec(text), await parseSpec(reordered))

    expect(isEmptyDiff(diff)).toBe(true)
  })
})

describe('summarizeDiff', () => {
  it('lists only the non-zero counts', async () => {
    const before = await parse([
      { path: '/a' },
      { path: '/b' },
      { path: '/c', body: 'x' },
    ])
    const after = await parse([
      { path: '/a' },
      { path: '/c', body: 'y' },
      { path: '/d' },
      { path: '/e' },
    ])

    expect(summarizeDiff('product-service', diffSpecs(before, after))).toBe(
      'product-service: 2 added, 1 changed, 1 removed',
    )
    expect(
      summarizeDiff('x', {
        added: [],
        removed: before.operations.slice(0, 1),
        changed: [],
      }),
    ).toBe('x: 1 removed')
  })
})
