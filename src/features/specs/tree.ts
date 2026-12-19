import type { ParsedOperation } from '#/lib/openapi/types'
import type { Environment, ServiceConfig } from '#/features/environments/model'
import type { OperationMark, ServiceSpecState, SpecsSnapshot } from './store'

export interface TreeOperation {
  operation: ParsedOperation
  mark: OperationMark | undefined
}

export interface TreeTag {
  name: string
  operations: TreeOperation[]
  /** True when any operation under this tag is new or changed this session. */
  marked: boolean
}

export interface TreeService {
  service: ServiceConfig
  state: ServiceSpecState
  tags: TreeTag[]
  /** Operations shown after filtering / all operations of the spec. */
  shown: number
  total: number
}

const UNTAGGED = 'untagged'
const METHOD_ORDER = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']

/** Every word of the query must appear in the path, summary, operationId or method (any case). */
export function matchesQuery(
  operation: ParsedOperation,
  query: string,
): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return true
  const haystack = [
    operation.method,
    operation.path,
    operation.summary,
    operation.operationId,
  ]
    .join(' ')
    .toLowerCase()
  return words.every((word) => haystack.includes(word))
}

function compareOperations(a: ParsedOperation, b: ParsedOperation): number {
  if (a.path !== b.path) return a.path < b.path ? -1 : 1
  return METHOD_ORDER.indexOf(a.method) - METHOD_ORDER.indexOf(b.method)
}

/** service → tag → operation, filtered by the search query. With a query, services with no match are left out. */
export function buildTree(
  environment: Environment,
  snapshot: SpecsSnapshot,
  query: string,
): TreeService[] {
  const filtering = query.trim() !== ''
  const tree: TreeService[] = []

  for (const service of environment.services) {
    const state = snapshot.services[service.id]
    if (!state) continue
    const marks = snapshot.marks[service.id] ?? {}
    const all = state.spec?.operations ?? []
    const matching = all.filter((o) => matchesQuery(o, query))
    if (filtering && matching.length === 0) continue

    const byTag = new Map<string, TreeOperation[]>()
    for (const operation of [...matching].sort(compareOperations)) {
      for (const tag of operation.tags.length > 0
        ? operation.tags
        : [UNTAGGED]) {
        const list = byTag.get(tag) ?? []
        list.push({ operation, mark: marks[operation.key] })
        byTag.set(tag, list)
      }
    }

    const tags = [...byTag.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([name, operations]) => ({
        name,
        operations,
        marked: operations.some((o) => o.mark !== undefined),
      }))

    tree.push({
      service,
      state,
      tags,
      shown: matching.length,
      total: all.length,
    })
  }
  return tree
}
