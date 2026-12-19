import type { AuthProfile } from './profile'
import type { AuthSnapshot, SessionToken } from './store'

/**
 * Whether a profile can put a credential on a request right now.
 * `ready`: a token is loaded or a pasted secret is saved. `saved`: a refresh token is in the keychain and
 * the access token is fetched with the next request. `none`: nothing.
 */
export interface ProfileStatus {
  state: 'ready' | 'saved' | 'none'
  session?: SessionToken
}

export function profileStatus(
  snapshot: AuthSnapshot,
  profile: AuthProfile,
): ProfileStatus {
  if (profile.kind === 'static' || profile.kind === 'basic') {
    return snapshot.stored[profile.id] ? { state: 'ready' } : { state: 'none' }
  }
  const session = snapshot.sessions[profile.id]
  if (session) return { state: 'ready', session }
  if (profile.kind === 'login' && snapshot.stored[profile.id]) {
    return { state: 'saved' }
  }
  return { state: 'none' }
}

export const KIND_LABEL: Record<AuthProfile['kind'], string> = {
  static: 'Token or API key',
  basic: 'Basic',
  login: 'Login',
  exchange: 'Token exchange',
}
