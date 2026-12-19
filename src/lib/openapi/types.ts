export const HTTP_METHODS = [
  'get',
  'put',
  'post',
  'delete',
  'options',
  'head',
  'patch',
  'trace',
] as const

export type HttpMethod = (typeof HTTP_METHODS)[number]

/** An operation as the explorer and (later) the request editor use it. $refs are already resolved. */
export interface ParsedOperation {
  /** `METHOD /path/{template}`: what identifies an operation across spec versions. */
  key: string
  method: Uppercase<HttpMethod>
  path: string
  operationId: string | undefined
  summary: string | undefined
  tags: string[]
  deprecated: boolean
  /** Path-level and operation-level parameters merged, the latter winning. */
  parameters: unknown[]
  requestBody: unknown
  responses: unknown
  /** Normalised JSON of parameters, request body and responses: equal text means "unchanged". */
  signature: string
}

export interface ParsedSpec {
  title: string
  version: string
  openapi: string
  operations: ParsedOperation[]
}
