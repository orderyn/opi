import { describeError, isHttpError } from '#/lib/tauri'
import type { HttpResponse, SendFn } from '#/lib/tauri'
import type { ParsedOperation } from '#/lib/openapi/types'
import { NO_AUTH, buildRequest, createDraft, exampleBodyText } from './draft'
import type { AuthChoice, RequestDraft } from './draft'

/** The key of an operation's draft and response: they are kept per environment. */
export const requestKey = (
  environmentId: string,
  serviceId: string,
  operationKey: string,
) => `${environmentId}|${serviceId}|${operationKey}`

export type ResponseState =
  | { phase: 'idle' }
  | { phase: 'sending' }
  | {
      phase: 'done'
      request: { method: string; url: string }
      response: HttpResponse
    }
  | {
      phase: 'failed'
      request: { method: string; url: string }
      /** One line for the user, e.g. "Certificate problem: ...". */
      message: string
      kind: string
    }

export interface RequestEntry {
  draft: RequestDraft
  /** The saved-request file this draft came from or was saved to, if any. */
  savedPath?: string
  response: ResponseState
}

/**
 * Gives the header of the draft's auth profile, or undefined when there is no credential. `rejected` is
 * the header value the service just answered 401 to: a new one is wanted then.
 */
export type Authorize = (
  auth: AuthChoice,
  rejected?: string,
) => Promise<{ name: string; value: string } | undefined>

export interface SendInput {
  baseUrl: string
  operation: ParsedOperation
  authorize?: Authorize
}

/** What the user typed, and the last response, for every operation visited this session. */
export class RequestStore {
  private snapshot: Record<string, RequestEntry | undefined> = {}
  private readonly listeners = new Set<() => void>()

  constructor(private readonly send: SendFn) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getSnapshot = () => this.snapshot

  /** Creates the entry (with a fresh example body) the first time an operation is opened. */
  ensure(key: string, operation: ParsedOperation, auth?: AuthChoice) {
    if (this.snapshot[key]) return
    this.set(key, {
      draft: createDraft(operation, auth),
      response: { phase: 'idle' },
    })
  }

  updateDraft(key: string, update: (draft: RequestDraft) => RequestDraft) {
    const entry = this.snapshot[key]
    if (entry) this.set(key, { ...entry, draft: update(entry.draft) })
  }

  /** Replaces what is typed, e.g. when a saved request or a history entry is opened. */
  loadDraft(
    key: string,
    operation: ParsedOperation,
    draft: RequestDraft,
    savedPath?: string,
  ) {
    this.ensure(key, operation)
    const entry = this.snapshot[key]
    if (entry) this.set(key, { ...entry, draft, savedPath })
  }

  /** A saved request was renamed (moved to `next`) or deleted (`next` undefined): drafts linked to it follow. */
  replaceSavedPath(old: string, next: string | undefined) {
    for (const [key, entry] of Object.entries(this.snapshot)) {
      if (entry?.savedPath === old) this.set(key, { ...entry, savedPath: next })
    }
  }

  setSavedPath(key: string, savedPath: string | undefined) {
    const entry = this.snapshot[key]
    if (entry) this.set(key, { ...entry, savedPath })
  }

  resetBody(key: string, operation: ParsedOperation) {
    this.updateDraft(key, (draft) => ({
      ...draft,
      body: exampleBodyText(operation),
    }))
  }

  async sendRequest(key: string, input: SendInput): Promise<void> {
    const entry = this.snapshot[key]
    if (!entry || entry.response.phase === 'sending') return

    const { draft } = entry
    const build = (authorization?: { name: string; value: string }) =>
      buildRequest({ ...input, draft, authorization })
    this.setResponse(key, { phase: 'sending' })
    let shown = { method: '', url: '' }
    try {
      const authorization =
        draft.auth === NO_AUTH ? undefined : await input.authorize?.(draft.auth)
      const request = build(authorization)
      shown = { method: request.method, url: request.url }
      let response = await this.send(request)

      // A 401 to a token Opi attached: renew it once and send the request once more.
      const attached =
        authorization !== undefined &&
        request.headers?.some(
          ([name, value]) =>
            name.toLowerCase() === authorization.name.toLowerCase() &&
            value === authorization.value,
        )
      if (response.status === 401 && authorization && attached) {
        const renewed = await input.authorize?.(draft.auth, authorization.value)
        if (renewed && renewed.value !== authorization.value) {
          response = await this.send(build(renewed))
        }
      }
      this.setResponse(key, { phase: 'done', request: shown, response })
    } catch (error) {
      this.setResponse(key, {
        phase: 'failed',
        request: shown,
        message: describeError(error),
        kind: isHttpError(error) ? error.kind : 'unavailable',
      })
    }
  }

  private setResponse(key: string, response: ResponseState) {
    const entry = this.snapshot[key]
    if (entry) this.set(key, { ...entry, response })
  }

  private set(key: string, entry: RequestEntry) {
    this.snapshot = { ...this.snapshot, [key]: entry }
    this.listeners.forEach((listener) => listener())
  }
}
