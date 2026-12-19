import { dereference } from '@scalar/openapi-parser'
import { HTTP_METHODS } from './types'
import type { ParsedOperation, ParsedSpec } from './types'
import { stableStringify } from './stable-json'

/** The body is not a usable OpenAPI 3 document. The message is shown to the user. */
export class SpecParseError extends Error {}

type Json = Record<string, unknown>

function isObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

/**
 * Parses and dereferences a spec. Only the structural checks Opi needs are made here: the
 * schema-level validator of the same library compiles code at runtime (`new Function`),
 * which the app's strict CSP forbids, and a half-valid spec is still worth browsing.
 */
export async function parseSpec(body: string): Promise<ParsedSpec> {
  let document: unknown
  try {
    document = JSON.parse(body)
  } catch {
    throw new SpecParseError('The response is not JSON')
  }
  if (!isObject(document)) {
    throw new SpecParseError('The response is not an OpenAPI document')
  }
  const openapi = asString(document.openapi)
  if (!openapi?.startsWith('3.')) {
    throw new SpecParseError(
      openapi
        ? `Unsupported OpenAPI version ${openapi} (Opi reads 3.x)`
        : 'The response has no "openapi" version, so it is not an OpenAPI document',
    )
  }

  const { schema, errors } = await dereference(document)
  if (!schema || (errors && errors.length > 0)) {
    throw new SpecParseError(
      `Could not resolve $refs: ${errors?.[0]?.message ?? 'unknown error'}`,
    )
  }
  const resolved = schema
  const info = isObject(resolved.info) ? resolved.info : {}

  return {
    openapi,
    title: asString(info.title) ?? '',
    version: asString(info.version) ?? '',
    operations: readOperations(resolved),
  }
}

function readOperations(document: Json): ParsedOperation[] {
  const paths = isObject(document.paths) ? document.paths : {}
  const operations: ParsedOperation[] = []

  for (const [path, item] of Object.entries(paths)) {
    if (!isObject(item)) continue
    const pathParameters = Array.isArray(item.parameters) ? item.parameters : []

    for (const method of HTTP_METHODS) {
      const operation = item[method]
      if (!isObject(operation)) continue

      const parameters = mergeParameters(
        pathParameters,
        Array.isArray(operation.parameters) ? operation.parameters : [],
      )
      const requestBody = operation.requestBody ?? null
      const responses = operation.responses ?? null

      operations.push({
        key: `${method.toUpperCase()} ${path}`,
        method: method.toUpperCase() as ParsedOperation['method'],
        path,
        operationId: asString(operation.operationId),
        summary: asString(operation.summary),
        tags: Array.isArray(operation.tags)
          ? operation.tags.filter((t): t is string => typeof t === 'string')
          : [],
        deprecated: operation.deprecated === true,
        parameters,
        requestBody,
        responses,
        signature: stableStringify({ parameters, requestBody, responses }),
      })
    }
  }
  return operations
}

/** A parameter is identified by name + location; the operation's own wins over the path's. */
function mergeParameters(fromPath: unknown[], fromOperation: unknown[]) {
  const id = (p: unknown) =>
    isObject(p) ? `${String(p.in)}:${String(p.name)}` : String(p)
  const merged = new Map<string, unknown>()
  for (const p of fromPath) merged.set(id(p), p)
  for (const p of fromOperation) merged.set(id(p), p)
  return [...merged.values()]
}
