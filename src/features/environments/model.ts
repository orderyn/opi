import type { AuthProfile } from '#/features/auth/profile'
import { fillTemplate, templateFields } from '#/features/auth/profile'

export interface ServiceConfig {
  /** Letters, digits, `-` and `_`: part of file names and request keys. */
  id: string
  name: string
  baseUrl: string
  specPath: string
}

export interface Environment {
  /** Letters, digits, `-` and `_`: part of file names and keychain entries. */
  id: string
  name: string
  services: ServiceConfig[]
  /** The credentials a request can use in this environment. */
  auth: AuthProfile[]
  pollIntervalSeconds: number
}

export const DEFAULT_SPEC_PATH = '/v3/api-docs'
export const DEFAULT_POLL_SECONDS = 5

export function joinUrl(baseUrl: string, path: string): string {
  return `${baseUrl.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`
}

export function specUrl(service: ServiceConfig): string {
  return joinUrl(service.baseUrl, service.specPath)
}

/** A readable id from a name (`My API` becomes `my-api`), made unique among `taken`. */
export function makeId(name: string, taken: Iterable<string>): string {
  const used = new Set(taken)
  const base =
    name
      .toLowerCase()
      .replace(/đ/g, 'd')
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40)
      .replace(/-+$/, '') || 'item'
  let id = base
  for (let n = 2; used.has(id); n++) id = `${base}-${n}`
  return id
}

export function emptyEnvironment(
  name: string,
  taken: Iterable<string>,
): Environment {
  return {
    id: makeId(name, taken),
    name,
    services: [],
    auth: [],
    pollIntervalSeconds: DEFAULT_POLL_SECONDS,
  }
}

const ID = /^[A-Za-z0-9_-]{1,64}$/

function validJson(template: string): boolean {
  const names = templateFields(template)
  try {
    JSON.parse(
      fillTemplate(template, Object.fromEntries(names.map((n) => [n, 'x']))),
    )
    return true
  } catch {
    return false
  }
}

/** What is wrong with an environment, as sentences for the editor; empty when it can be saved. */
export function validateEnvironment(env: Environment): string[] {
  const problems: string[] = []
  if (!env.name.trim()) problems.push('The environment needs a name.')
  if (!(env.pollIntervalSeconds >= 1))
    problems.push('The poll interval must be at least 1 second.')

  const serviceIds = new Set<string>()
  for (const service of env.services) {
    const label = service.name.trim() || service.id
    if (!ID.test(service.id) || serviceIds.has(service.id))
      problems.push(`Service “${label}” has an invalid or repeated id.`)
    serviceIds.add(service.id)
    if (!service.name.trim()) problems.push('A service needs a name.')
    try {
      const url = new URL(service.baseUrl)
      if (url.protocol !== 'http:' && url.protocol !== 'https:')
        throw new Error()
    } catch {
      problems.push(
        `Service “${label}” needs a base URL starting with http:// or https://.`,
      )
    }
    if (!service.specPath.startsWith('/'))
      problems.push(`The spec path of “${label}” must start with /.`)
  }

  const profileIds = new Set<string>()
  for (const profile of env.auth) {
    const label = profile.name.trim() || profile.id
    if (!ID.test(profile.id) || profileIds.has(profile.id))
      problems.push(`Auth profile “${label}” has an invalid or repeated id.`)
    profileIds.add(profile.id)
    if (!profile.name.trim()) problems.push('An auth profile needs a name.')
    if (profile.kind !== 'basic' && !profile.headerName.trim())
      problems.push(`Auth profile “${label}” needs a header name.`)
    if (profile.kind === 'basic' && !profile.username.trim())
      problems.push(`Auth profile “${label}” needs a user name.`)
    if (profile.kind === 'login' || profile.kind === 'exchange') {
      if (!serviceIds.has(profile.serviceId))
        problems.push(
          `Auth profile “${label}” points at a service that does not exist.`,
        )
      const calls =
        profile.kind === 'login'
          ? [profile.login, profile.refresh, profile.logout]
          : [profile.call]
      for (const call of calls) {
        if (!call) continue
        if (!call.path.startsWith('/'))
          problems.push(`A request path of “${label}” must start with /.`)
        if (!validJson(call.body))
          problems.push(`A request body of “${label}” is not valid JSON.`)
      }
      if (!profile.tokens.access.trim())
        problems.push(
          `Auth profile “${label}” needs the path of the access token in the answer.`,
        )
      if (
        profile.kind === 'login' &&
        profile.refresh &&
        !profile.tokens.refresh?.trim()
      )
        problems.push(
          `Auth profile “${label}” has a refresh request but no path of the refresh token.`,
        )
    }
  }
  for (const profile of env.auth) {
    if (profile.kind !== 'exchange') continue
    let from: string | undefined = profile.from
    const seen = new Set([profile.id])
    while (from) {
      if (seen.has(from)) {
        problems.push(`Auth profile “${profile.name}” depends on itself.`)
        break
      }
      seen.add(from)
      const next = env.auth.find((p) => p.id === from)
      if (!next) {
        problems.push(
          `Auth profile “${profile.name}” uses a profile that does not exist.`,
        )
        break
      }
      from = next.kind === 'exchange' ? next.from : undefined
    }
  }
  return problems
}
