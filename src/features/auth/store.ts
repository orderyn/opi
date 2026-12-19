import type { Environment } from '#/features/environments/model'
import { joinUrl } from '#/features/environments/model'
import { decodeBody, readProblem } from '#/features/request/response'
import { describeError } from '#/lib/tauri'
import type { HttpResponse, SendFn, TokenApi } from '#/lib/tauri'
import { decodeJwt } from './jwt'
import type { JwtClaims } from './jwt'
import {
  fillTemplate,
  headerSpec,
  headerValue,
  inputFields,
  isSecretField,
  pickJson,
} from './profile'
import type {
  AuthProfile,
  ExchangeProfile,
  HttpCall,
  LoginProfile,
  TokenPaths,
} from './profile'

/** An access token is renewed when it has less than this left. */
export const REFRESH_MARGIN_MS = 30_000

/** The header a request carries for a profile. */
export interface AuthHeader {
  name: string
  value: string
}

export interface SessionToken {
  /** In memory only. Never written to disk, never logged. */
  accessToken: string
  /** Milliseconds since the epoch; far in the future when the token says nothing about its life. */
  expiresAt: number
  /** Only a JWT has claims. */
  claims: JwtClaims | null
  /** What was typed into an exchange (secret-looking fields left out), so it can be asked again. */
  inputs?: Record<string, string>
}

export type BusyAction = 'restoring' | 'login' | 'exchange' | 'logout'

export interface AuthSnapshot {
  environmentId: string | null
  /** Access tokens of the login and exchange profiles that are signed in, by profile id. */
  sessions: Record<string, SessionToken | undefined>
  /** The keychain holds a secret for the profile: a refresh token, or the pasted token or password. */
  stored: Record<string, boolean | undefined>
  busy: { profileId: string | null; action: BusyAction } | null
  /** Why a session ended, until the next successful sign-in. */
  notice: string | null
}

type Outcome = 'ok' | 'expired' | 'unavailable'

export interface AuthDeps {
  send: SendFn
  tokens: TokenApi
  now?: () => number
}

export function sessionExpired(profile: AuthProfile): string {
  return profile.kind === 'exchange'
    ? `${profile.name} session expired, open it again`
    : `${profile.name} session expired, log in again`
}

interface TokenAnswer {
  accessToken: string
  refreshToken?: string
  expiresIn?: number
}

function readText(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

/** Reads a token answer where the profile says the values are. */
function readTokens(
  response: HttpResponse,
  paths: Pick<TokenPaths, 'access' | 'refresh' | 'expiresIn'>,
): TokenAnswer | null {
  const body = decodeBody(response)
  if (body.kind !== 'json') return null
  let json: unknown
  try {
    json = JSON.parse(body.text)
  } catch {
    return null
  }
  const accessToken = readText(pickJson(json, paths.access))
  if (!accessToken) return null
  const life = paths.expiresIn ? pickJson(json, paths.expiresIn) : undefined
  const seconds = typeof life === 'string' ? Number(life) : life
  return {
    accessToken,
    refreshToken: paths.refresh
      ? readText(pickJson(json, paths.refresh))
      : undefined,
    expiresIn:
      typeof seconds === 'number' && Number.isFinite(seconds)
        ? seconds
        : undefined,
  }
}

/** One line for the user from a failed auth call; never includes anything that was sent. */
function explain(response: HttpResponse): string {
  const problem = readProblem(decodeBody(response))
  if (problem) {
    const fields = problem.errors?.map(([k, v]) => `${k}: ${v}`) ?? []
    const text = [problem.detail ?? problem.title, ...fields]
      .filter(Boolean)
      .join('; ')
    const code = problem.code ? ` (${problem.code})` : ''
    return `${text || `HTTP ${response.status}`}${code}`
  }
  return `HTTP ${response.status}`
}

const isOk = (r: HttpResponse) => r.status >= 200 && r.status < 300
/** The service understood the call and said no: the credentials are bad, not the network. */
const isRejected = (r: HttpResponse) => [400, 401, 403].includes(r.status)

function basicCredential(username: string, password: string): string {
  const bytes = new TextEncoder().encode(`${username}:${password}`)
  return btoa(String.fromCharCode(...bytes))
}

const EMPTY: AuthSnapshot = {
  environmentId: null,
  sessions: {},
  stored: {},
  busy: null,
  notice: null,
}

export class AuthStore {
  private snapshot: AuthSnapshot = EMPTY
  private environment: Environment | null = null
  /** Bumped when another environment is chosen, so answers that were in flight are dropped. */
  private generation = 0
  private readonly secrets = new Map<string, string>()
  private readonly listeners = new Set<() => void>()
  private readonly inFlight = new Map<string, Promise<Outcome>>()
  private readonly now: () => number

  constructor(private readonly deps: AuthDeps) {
    this.now = deps.now ?? Date.now
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getSnapshot = () => this.snapshot

  /**
   * Points the store at an environment. Another environment starts from nothing; the same one edited
   * keeps the sessions of the profiles that did not change.
   */
  async setEnvironment(next: Environment | null): Promise<void> {
    const previous = this.environment
    this.environment = next

    if (previous?.id !== next?.id) {
      this.generation++
      this.secrets.clear()
      this.inFlight.clear()
      this.snapshot = { ...EMPTY, environmentId: next?.id ?? null }
      this.emit()
      if (next) await this.restoreProfiles(next.auth)
      return
    }
    if (!previous || !next) return

    // a login or exchange also changes when the host it talks to does
    const fingerprint = (env: Environment, p: AuthProfile) =>
      JSON.stringify([
        p,
        p.kind === 'login' || p.kind === 'exchange'
          ? env.services.find((s) => s.id === p.serviceId)?.baseUrl
          : null,
      ])
    const before = new Map(
      previous.auth.map((p) => [p.id, fingerprint(previous, p)]),
    )
    const changed = new Set(
      next.auth
        .filter((p) => before.get(p.id) !== fingerprint(next, p))
        .map((p) => p.id),
    )
    for (const id of before.keys()) {
      if (!next.auth.some((p) => p.id === id)) changed.add(id)
    }
    if (changed.size === 0) return

    for (const id of [...changed]) {
      for (const dependent of this.dependents(id, previous)) {
        changed.add(dependent)
      }
    }
    for (const id of changed) {
      this.secrets.delete(id)
      this.inFlight.delete(id)
    }
    const sessions = { ...this.snapshot.sessions }
    const stored = { ...this.snapshot.stored }
    for (const id of changed) {
      delete sessions[id]
      delete stored[id]
    }
    this.patch({ sessions, stored })
    await this.restoreProfiles(next.auth.filter((p) => changed.has(p.id)))
  }

  /** Picks up what an earlier run left in the keychain: pasted secrets, and refresh tokens that become access tokens. */
  async restore(): Promise<void> {
    if (this.environment) await this.restoreProfiles(this.environment.auth)
  }

  private async restoreProfiles(profiles: AuthProfile[]): Promise<void> {
    const env = this.environment
    if (!env) return
    const gen = this.generation
    this.patch({ busy: { profileId: null, action: 'restoring' } }, gen)
    try {
      await Promise.all(
        profiles.map(async (profile) => {
          if (profile.kind === 'exchange') return
          try {
            const secret = await this.deps.tokens.get(env.id, profile.id)
            if (gen !== this.generation) return
            if (secret === null) return
            if (profile.kind === 'login') {
              this.patch(
                { stored: { ...this.snapshot.stored, [profile.id]: true } },
                gen,
              )
              if (profile.refresh) await this.renew(profile)
            } else {
              this.secrets.set(profile.id, secret)
              this.patch(
                { stored: { ...this.snapshot.stored, [profile.id]: true } },
                gen,
              )
            }
          } catch {
            // the keychain is unavailable: the profile simply starts signed out
          }
        }),
      )
    } finally {
      this.patch({ busy: null }, gen)
    }
  }

  /** Signs in with a login profile. `values` fills the `{{placeholders}}` of its request. Returns an error message, or null. */
  async login(
    profileId: string,
    values: Record<string, string>,
  ): Promise<string | null> {
    const env = this.environment
    const profile = this.find(profileId)
    if (!env || profile?.kind !== 'login') return 'This is not a login profile'
    const gen = this.generation
    this.patch({ busy: { profileId, action: 'login' } }, gen)
    try {
      const response = await this.post(env, profile.serviceId, profile.login, {
        values,
      })
      if (!isOk(response)) return explain(response)
      const answer = readTokens(response, profile.tokens)
      if (!answer)
        return `The answer has no access token at "${profile.tokens.access}"`

      const keep = profile.refresh && answer.refreshToken
      if (keep) {
        await this.deps.tokens.set(env.id, profileId, answer.refreshToken ?? '')
      } else {
        await this.deps.tokens.clear(env.id, profileId)
      }
      if (gen !== this.generation) return null
      this.signedIn(profileId, this.toSession(answer), Boolean(keep))
      return null
    } catch (error) {
      return describeError(error)
    } finally {
      this.patch({ busy: null }, gen)
    }
  }

  /** Swaps the token of the parent profile for this one's. Returns an error message, or null. */
  async exchange(
    profileId: string,
    values: Record<string, string>,
  ): Promise<string | null> {
    const env = this.environment
    const profile = this.find(profileId)
    if (!env || profile?.kind !== 'exchange')
      return 'This is not an exchange profile'
    const parent = this.find(profile.from)
    const gen = this.generation
    this.patch({ busy: { profileId, action: 'exchange' } }, gen)
    try {
      const authorization = parent
        ? await this.authorizationFor(parent.id)
        : undefined
      if (!authorization)
        return `Sign in first: ${profile.name} needs a token from ${parent?.name ?? profile.from}`

      const response = await this.post(env, profile.serviceId, profile.call, {
        values,
        authorization,
      })
      if (!isOk(response)) return explain(response)
      const answer = readTokens(response, profile.tokens)
      if (!answer)
        return `The answer has no access token at "${profile.tokens.access}"`
      if (gen !== this.generation) return null
      this.signedIn(
        profileId,
        this.toSession(answer, this.plainInputs(values)),
        false,
      )
      return null
    } catch (error) {
      return describeError(error)
    } finally {
      this.patch({ busy: null }, gen)
    }
  }

  /**
   * Ends a profile's session: tells the service when the profile has a logout request, then clears
   * the token and the keychain entry whatever the answer was. Returns a message when something could
   * not be done.
   */
  async logout(profileId: string): Promise<string | null> {
    const env = this.environment
    const profile = this.find(profileId)
    if (!env || !profile) return null
    const gen = this.generation
    this.patch({ busy: { profileId, action: 'logout' } }, gen)
    let problem: string | null = null
    try {
      if (profile.kind === 'login' && profile.logout) {
        problem = await this.tellLogout(env, profile)
      }
      try {
        await this.deps.tokens.clear(env.id, profileId)
      } catch (error) {
        problem = `The keychain entry could not be removed: ${String(error)}`
      }
    } finally {
      if (gen === this.generation) {
        this.secrets.delete(profileId)
        const sessions = { ...this.snapshot.sessions }
        const stored = { ...this.snapshot.stored }
        for (const id of [profileId, ...this.dependents(profileId, env)]) {
          delete sessions[id]
          delete stored[id]
        }
        this.patch({ sessions, stored, notice: null, busy: null })
      }
    }
    return problem
  }

  private async tellLogout(
    env: Environment,
    profile: LoginProfile,
  ): Promise<string | null> {
    const call = profile.logout
    if (!call) return null
    try {
      const refreshToken = await this.deps.tokens.get(env.id, profile.id)
      const session = this.snapshot.sessions[profile.id]
      if (!refreshToken && !session) return null
      if (!refreshToken && call.body.includes('refreshToken')) return null
      const response = await this.post(env, profile.serviceId, call, {
        values: { refreshToken: refreshToken ?? '' },
        authorization: session ? this.headerFor(profile, session) : undefined,
      })
      return isOk(response)
        ? null
        : `The service did not accept the logout: ${explain(response)}`
    } catch (error) {
      return `The service could not be told: ${describeError(error)}`
    }
  }

  /** Remembers a pasted token, API key or password for a static or basic profile (in the keychain). */
  async setSecret(profileId: string, secret: string): Promise<string | null> {
    const env = this.environment
    const profile = this.find(profileId)
    if (!env || (profile?.kind !== 'static' && profile?.kind !== 'basic'))
      return 'This profile does not take a pasted secret'
    if (!secret) return 'Enter a value first'
    try {
      await this.deps.tokens.set(env.id, profileId, secret)
      this.secrets.set(profileId, secret)
      this.patch({ stored: { ...this.snapshot.stored, [profileId]: true } })
      return null
    } catch (error) {
      return describeError(error)
    }
  }

  async clearSecret(profileId: string): Promise<string | null> {
    return this.logout(profileId)
  }

  /**
   * The header to send for a profile, renewing the token first when it is about to expire.
   * `rejected` is the header value the service just answered 401 to: the token is then renewed unless
   * another request already did. Undefined means there is no usable credential.
   */
  async authorizationFor(
    profileId: string,
    rejected?: string,
  ): Promise<AuthHeader | undefined> {
    const env = this.environment
    const profile = this.find(profileId)
    if (!env || !profile) return undefined

    if (profile.kind === 'static' || profile.kind === 'basic') {
      let secret = this.secrets.get(profileId)
      if (secret === undefined) {
        const stored = await this.deps.tokens
          .get(env.id, profileId)
          .catch(() => null)
        if (stored === null) return undefined
        this.secrets.set(profileId, stored)
        secret = stored
      }
      const credential =
        profile.kind === 'basic'
          ? basicCredential(profile.username, secret)
          : secret
      const spec = headerSpec(profile)
      return { name: spec.headerName, value: headerValue(spec, credential) }
    }

    const current = () => {
      const session = this.snapshot.sessions[profileId]
      return session ? this.headerFor(profile, session) : undefined
    }
    const session = this.snapshot.sessions[profileId]
    const loadable =
      profile.kind === 'login' && this.snapshot.stored[profileId] === true
    if (!session && !loadable) return undefined

    const stale =
      !session ||
      session.expiresAt - this.now() < REFRESH_MARGIN_MS ||
      (rejected !== undefined && current()?.value === rejected)
    if (stale) await this.renew(profile)
    return current()
  }

  private renew(profile: LoginProfile | ExchangeProfile): Promise<Outcome> {
    const running = this.inFlight.get(profile.id)
    if (running) return running
    const gen = this.generation
    const work = (
      profile.kind === 'login'
        ? this.renewLogin(profile, gen)
        : this.renewExchange(profile, gen)
    )
      .catch((): Outcome => 'unavailable')
      .finally(() => {
        if (gen === this.generation) this.inFlight.delete(profile.id)
      })
    this.inFlight.set(profile.id, work)
    return work
  }

  private async renewLogin(
    profile: LoginProfile,
    gen: number,
  ): Promise<Outcome> {
    const env = this.environment
    if (!env) return 'unavailable'
    const refreshToken = profile.refresh
      ? await this.deps.tokens.get(env.id, profile.id)
      : null
    if (gen !== this.generation) return 'unavailable'
    if (!profile.refresh || !refreshToken) return this.expire(profile, gen)

    const response = await this.post(env, profile.serviceId, profile.refresh, {
      values: { refreshToken },
    })
    if (gen !== this.generation) return 'unavailable'
    if (isOk(response)) {
      const answer = readTokens(response, profile.tokens)
      if (!answer) return 'unavailable'
      if (answer.refreshToken && answer.refreshToken !== refreshToken) {
        await this.deps.tokens.set(env.id, profile.id, answer.refreshToken)
      }
      if (gen !== this.generation) return 'unavailable'
      this.patch(
        {
          sessions: {
            ...this.snapshot.sessions,
            [profile.id]: this.toSession(answer),
          },
          stored: { ...this.snapshot.stored, [profile.id]: true },
          notice: null,
        },
        gen,
      )
      return 'ok'
    }
    if (isRejected(response)) {
      await this.deps.tokens.clear(env.id, profile.id)
      return this.expire(profile, gen)
    }
    return 'unavailable'
  }

  /** An exchanged token has no refresh token: it is renewed by asking again with what was typed before. */
  private async renewExchange(
    profile: ExchangeProfile,
    gen: number,
  ): Promise<Outcome> {
    const env = this.environment
    if (!env) return 'unavailable'
    const inputs = this.snapshot.sessions[profile.id]?.inputs
    const complete =
      inputs !== undefined &&
      inputFields(profile.call).every((name) => name in inputs)
    const parent = this.find(profile.from)
    const authorization = parent
      ? await this.authorizationFor(parent.id)
      : undefined
    if (!complete || !authorization) return this.expire(profile, gen)

    const response = await this.post(env, profile.serviceId, profile.call, {
      values: inputs,
      authorization,
    })
    if (gen !== this.generation) return 'unavailable'
    if (isOk(response)) {
      const answer = readTokens(response, profile.tokens)
      if (!answer) return 'unavailable'
      this.patch(
        {
          sessions: {
            ...this.snapshot.sessions,
            [profile.id]: this.toSession(answer, inputs),
          },
        },
        gen,
      )
      return 'ok'
    }
    return isRejected(response) ? this.expire(profile, gen) : 'unavailable'
  }

  private expire(profile: AuthProfile, gen: number): Outcome {
    const sessions = { ...this.snapshot.sessions }
    delete sessions[profile.id]
    this.patch(
      {
        sessions,
        stored: { ...this.snapshot.stored, [profile.id]: false },
        notice: sessionExpired(profile),
      },
      gen,
    )
    return 'expired'
  }

  private signedIn(profileId: string, session: SessionToken, stored: boolean) {
    const sessions = { ...this.snapshot.sessions }
    const keepStored = { ...this.snapshot.stored }
    // a token swapped from this one belongs to the old sign-in
    for (const id of this.dependents(profileId, this.environment)) {
      delete sessions[id]
    }
    sessions[profileId] = session
    if (this.find(profileId)?.kind === 'login') keepStored[profileId] = stored
    this.patch({ sessions, stored: keepStored, notice: null })
  }

  /** Profiles whose token comes from this one (directly or through others). */
  private dependents(id: string, env: Environment | null): string[] {
    if (!env) return []
    const found: string[] = []
    const visit = (parent: string) => {
      for (const p of env.auth) {
        if (
          p.kind === 'exchange' &&
          p.from === parent &&
          !found.includes(p.id)
        ) {
          found.push(p.id)
          visit(p.id)
        }
      }
    }
    visit(id)
    return found
  }

  private find(id: string): AuthProfile | undefined {
    return this.environment?.auth.find((p) => p.id === id)
  }

  private headerFor(profile: AuthProfile, session: SessionToken): AuthHeader {
    const spec = headerSpec(profile)
    return {
      name: spec.headerName,
      value: headerValue(spec, session.accessToken),
    }
  }

  private post(
    env: Environment,
    serviceId: string,
    call: HttpCall,
    options: { values: Record<string, string>; authorization?: AuthHeader },
  ): Promise<HttpResponse> {
    const service = env.services.find((s) => s.id === serviceId)
    if (!service) {
      return Promise.reject(
        new Error(`The service "${serviceId}" is not in this environment`),
      )
    }
    const headers: [string, string][] = [['content-type', 'application/json']]
    if (options.authorization) {
      headers.push([options.authorization.name, options.authorization.value])
    }
    const body = fillTemplate(call.body, options.values)
    return this.deps.send({
      method: 'POST',
      url: joinUrl(service.baseUrl, call.path),
      headers,
      body: body.trim() === '' ? null : body,
    })
  }

  /** What was typed, without the fields that look secret: those are never kept, not even in memory. */
  private plainInputs(values: Record<string, string>): Record<string, string> {
    return Object.fromEntries(
      Object.entries(values).filter(([name]) => !isSecretField(name)),
    )
  }

  private toSession(
    answer: TokenAnswer,
    inputs?: Record<string, string>,
  ): SessionToken {
    const claims = decodeJwt(answer.accessToken)
    // No expiry anywhere: never renew ahead of time, the 401 retry covers it.
    let expiresAt = Number.MAX_SAFE_INTEGER
    if (claims?.exp !== undefined) expiresAt = claims.exp * 1000
    else if (answer.expiresIn !== undefined)
      expiresAt = this.now() + answer.expiresIn * 1000
    return { accessToken: answer.accessToken, expiresAt, claims, inputs }
  }

  private patch(change: Partial<AuthSnapshot>, gen?: number) {
    if (gen !== undefined && gen !== this.generation) return
    this.snapshot = { ...this.snapshot, ...change }
    this.emit()
  }

  private emit() {
    this.listeners.forEach((listener) => listener())
  }
}
