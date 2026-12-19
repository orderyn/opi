import type { ParsedOperation } from '#/lib/openapi/types'
import type { SavedRequest } from './model'

export type Match =
  | { kind: 'matched'; operation: ParsedOperation; by: 'operationId' | 'path' }
  | { kind: 'orphaned' }

/** springdoc numbers duplicate operationIds: `getX`, `getX_1`. */
const withoutSuffix = (id: string | undefined) => id?.replace(/_\d+$/, '')

/**
 * Finds the operation a saved request belongs to in the live spec of its service (DESIGN.md 4.5):
 * the operationId first, then method + path. When the operationId points at one operation and
 * method + path at another whose id differs only by springdoc's numbering, method + path wins.
 */
export function matchSaved(
  saved: SavedRequest,
  operations: ParsedOperation[],
): Match {
  const byId = saved.operation.operationId
    ? operations.find((o) => o.operationId === saved.operation.operationId)
    : undefined
  const byPath = operations.find(
    (o) =>
      o.method === saved.operation.method && o.path === saved.operation.path,
  )

  if (byId && byPath && byId !== byPath) {
    if (withoutSuffix(byId.operationId) === withoutSuffix(byPath.operationId)) {
      return { kind: 'matched', operation: byPath, by: 'path' }
    }
  }
  if (byId) return { kind: 'matched', operation: byId, by: 'operationId' }
  if (byPath) return { kind: 'matched', operation: byPath, by: 'path' }
  return { kind: 'orphaned' }
}

/** The saved request with its operation brought up to date, or undefined when nothing changed. */
export function refreshedOperation(
  saved: SavedRequest,
  operation: ParsedOperation,
): SavedRequest | undefined {
  const current = saved.operation
  if (
    current.operationId === operation.operationId &&
    current.method === operation.method &&
    current.path === operation.path
  ) {
    return undefined
  }
  return {
    ...saved,
    operation: {
      operationId: operation.operationId,
      method: operation.method,
      path: operation.path,
    },
  }
}
