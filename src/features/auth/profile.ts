/**
 * How requests get their credentials. A profile belongs to an environment; a request picks one
 * (or none). Secrets are never part of a profile: they live in the OS keychain (see src-tauri/src/tokens.rs).
 */

interface ProfileBase {
  /** Letters, digits, `-` and `_`: it is part of the keychain entry name. */
  id: string
  name: string
}

/** The header a credential goes into: `<headerName>: <scheme> <value>`; an empty scheme sends the bare value. */
export interface HeaderSpec {
  headerName: string
  scheme: string
}

/** A token or API key you paste in once. The value is kept in the keychain. */
export interface StaticProfile extends ProfileBase, HeaderSpec {
  kind: 'static'
}

/** A user name in the profile, the password in the keychain. Sent as `Authorization: Basic …`. */
export interface BasicProfile extends ProfileBase {
  kind: 'basic'
  username: string
}

/** Where to find a value in a JSON answer: `access_token`, `data.token`, `items[0].id`; `a|b` tries each in turn. */
export type JsonPath = string

export interface HttpCall {
  /** Path on the service, e.g. `/api/v1/auth/login`. */
  path: string
  /** JSON text; `{{name}}` is replaced by what the user types (or `{{refreshToken}}` on refresh and logout). */
  body: string
}

export interface TokenPaths {
  access: JsonPath
  /** Without it the token cannot be renewed: it ends when it expires. */
  refresh?: JsonPath
  /** Seconds. Only used when the access token is not a JWT with an `exp`. */
  expiresIn?: JsonPath
}

/** A login request; the access token is kept in memory, the refresh token (if any) in the keychain. */
export interface LoginProfile extends ProfileBase, HeaderSpec {
  kind: 'login'
  serviceId: string
  login: HttpCall
  tokens: TokenPaths
  /** Called with `{{refreshToken}}`; its answer has the same shape as the login answer. */
  refresh?: HttpCall
  logout?: HttpCall
}

/** Swaps the token of another profile for a second one, e.g. a token scoped to a tenant. Renewed by asking again. */
export interface ExchangeProfile extends ProfileBase, HeaderSpec {
  kind: 'exchange'
  /** The profile whose token authorises the call. */
  from: string
  serviceId: string
  call: HttpCall
  tokens: Pick<TokenPaths, 'access' | 'expiresIn'>
}

export type AuthProfile =
  StaticProfile | BasicProfile | LoginProfile | ExchangeProfile

export const AUTHORIZATION: HeaderSpec = {
  headerName: 'Authorization',
  scheme: 'Bearer',
}

export function headerSpec(profile: AuthProfile): HeaderSpec {
  return profile.kind === 'basic'
    ? { headerName: 'Authorization', scheme: 'Basic' }
    : { headerName: profile.headerName, scheme: profile.scheme }
}

/** What goes in the header for a given credential. */
export function headerValue(spec: HeaderSpec, credential: string): string {
  return spec.scheme ? `${spec.scheme} ${credential}` : credential
}

/** Reads `a.b[0].c`; `x|y` returns the first path that gives a value. */
export function pickJson(json: unknown, path: JsonPath): unknown {
  for (const alternative of path.split('|')) {
    let current: unknown = json
    const steps = alternative
      .trim()
      .split(/[.[\]]+/)
      .filter(Boolean)
    for (const step of steps) {
      if (typeof current !== 'object' || current === null) {
        current = undefined
        break
      }
      current = (current as Record<string, unknown>)[step]
    }
    if (steps.length > 0 && current !== undefined && current !== null)
      return current
  }
  return undefined
}

const PLACEHOLDER = /\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g

/** Names of the `{{placeholders}}` in a template, in order, once each. */
export function templateFields(template: string): string[] {
  const names: string[] = []
  for (const match of template.matchAll(PLACEHOLDER)) {
    if (!names.includes(match[1])) names.push(match[1])
  }
  return names
}

/** Replaces `{{name}}` with the value, escaped for the inside of a JSON string. */
export function fillTemplate(
  template: string,
  values: Record<string, string>,
): string {
  return template.replace(PLACEHOLDER, (_, name: string) =>
    JSON.stringify(values[name] ?? '').slice(1, -1),
  )
}

/** Fields whose value must be hidden while typing and never remembered. */
export function isSecretField(name: string): boolean {
  return /pass|secret|token|key|pin/i.test(name)
}

/** The fields the user fills in for a login or exchange (everything but `refreshToken`). */
export function inputFields(call: HttpCall): string[] {
  return templateFields(call.body).filter((n) => n !== 'refreshToken')
}

export type ProfileKind = AuthProfile['kind']

export const PROFILE_KINDS: {
  kind: ProfileKind
  label: string
  hint: string
}[] = [
  {
    kind: 'static',
    label: 'Token or API key',
    hint: 'You paste a value once; it goes into a header.',
  },
  {
    kind: 'basic',
    label: 'Basic',
    hint: 'A user name and a password, sent as Authorization: Basic.',
  },
  {
    kind: 'login',
    label: 'Login request',
    hint: 'Opi calls a login endpoint, keeps the token, and renews it when a refresh request is set.',
  },
  {
    kind: 'exchange',
    label: 'Token exchange',
    hint: 'Swaps the token of another profile for a second one, for example one scoped to a tenant.',
  },
]

/** A new profile of a kind with starting values to edit. */
export function newProfile(
  kind: ProfileKind,
  id: string,
  name: string,
  where: { serviceId: string; from: string },
): AuthProfile {
  const bearer = { headerName: 'Authorization', scheme: 'Bearer' }
  switch (kind) {
    case 'static':
      return { kind, id, name, ...bearer }
    case 'basic':
      return { kind, id, name, username: '' }
    case 'login':
      return {
        kind,
        id,
        name,
        ...bearer,
        serviceId: where.serviceId,
        login: {
          path: '/login',
          body: '{ "username": "{{username}}", "password": "{{password}}" }',
        },
        tokens: { access: 'access_token|accessToken' },
      }
    case 'exchange':
      return {
        kind,
        id,
        name,
        ...bearer,
        from: where.from,
        serviceId: where.serviceId,
        call: { path: '/token', body: '{ "scope": "{{scope}}" }' },
        tokens: { access: 'access_token|accessToken' },
      }
  }
}
