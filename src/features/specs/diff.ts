import type { ParsedOperation, ParsedSpec } from '#/lib/openapi/types'

export interface SpecDiff {
  added: ParsedOperation[]
  removed: ParsedOperation[]
  /** The new version of each operation whose parameters, request body or responses changed. */
  changed: ParsedOperation[]
}

/** Operation-level diff. Operations are matched by `METHOD + path template`. */
export function diffSpecs(previous: ParsedSpec, next: ParsedSpec): SpecDiff {
  const before = new Map(previous.operations.map((o) => [o.key, o]))
  const after = new Map(next.operations.map((o) => [o.key, o]))

  return {
    added: next.operations.filter((o) => !before.has(o.key)),
    removed: previous.operations.filter((o) => !after.has(o.key)),
    changed: next.operations.filter((o) => {
      const old = before.get(o.key)
      return old !== undefined && old.signature !== o.signature
    }),
  }
}

export function isEmptyDiff(diff: SpecDiff): boolean {
  return (
    diff.added.length === 0 &&
    diff.removed.length === 0 &&
    diff.changed.length === 0
  )
}

/** "product-service: 2 added, 1 changed, 1 removed" (zero counts left out). */
export function summarizeDiff(serviceName: string, diff: SpecDiff): string {
  const parts = [
    [diff.added.length, 'added'],
    [diff.changed.length, 'changed'],
    [diff.removed.length, 'removed'],
  ]
    .filter(([count]) => count !== 0)
    .map(([count, word]) => `${count} ${word}`)
  return `${serviceName}: ${parts.join(', ')}`
}
