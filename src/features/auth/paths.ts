import type { Environment } from '#/features/environments/model'
import type { ParsedOperation } from '#/lib/openapi/types'
import type { AuthProfile, HttpCall } from './profile'

function calls(profile: AuthProfile): [string, HttpCall][] {
  if (profile.kind === 'login') {
    const list: [string, HttpCall][] = [['log in', profile.login]]
    if (profile.refresh) list.push(['refresh', profile.refresh])
    if (profile.logout) list.push(['log out', profile.logout])
    return list
  }
  if (profile.kind === 'exchange') return [['exchange', profile.call]]
  return []
}

/**
 * The requests of the environment's auth profiles that the service's live spec does not have as a POST
 * operation. A service whose spec is not loaded (offline, not loaded yet) has nothing to compare with,
 * so nothing is reported for it.
 */
export function missingAuthPaths(
  environment: Environment,
  operationsByService: Record<string, ParsedOperation[] | undefined>,
): string[] {
  const missing: string[] = []
  for (const profile of environment.auth) {
    if (profile.kind !== 'login' && profile.kind !== 'exchange') continue
    const operations = operationsByService[profile.serviceId]
    if (!operations) continue
    const known = new Set(operations.map((o) => o.key))
    for (const [label, call] of calls(profile)) {
      if (!known.has(`POST ${call.path}`)) {
        missing.push(`${profile.name}, ${label} (POST ${call.path})`)
      }
    }
  }
  return missing
}
