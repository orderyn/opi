import { useSyncExternalStore } from 'react'
import { NO_AUTH } from '#/features/request/draft'
import type { Authorize } from '#/features/request/store'
import { httpSend, keychainTokens } from '#/lib/tauri'
import { AuthStore } from './store'
import type { AuthSnapshot } from './store'

/** The one auth store of the app; it follows the active environment (see `setEnvironment`). */
export const authStore = new AuthStore({
  send: httpSend,
  tokens: keychainTokens,
})

export function useAuth(): AuthSnapshot {
  return useSyncExternalStore(authStore.subscribe, authStore.getSnapshot)
}

/** What the request editor asks before and after sending. */
export const authorize: Authorize = (auth, rejected) =>
  auth === NO_AUTH
    ? Promise.resolve(undefined)
    : authStore.authorizationFor(auth, rejected)
