import type { AuthProfile } from '#/features/auth/profile'
import type { AppDataFile, TokenApi } from '#/lib/tauri'
import { validateEnvironment } from './model'
import type { Environment } from './model'

export interface EnvironmentsSnapshot {
  environments: Environment[]
  activeId: string | null
  loaded: boolean
}

interface FileContent {
  version: 1
  activeId: string | null
  environments: Environment[]
}

function looksLikeEnvironment(value: unknown): value is Environment {
  if (typeof value !== 'object' || value === null) return false
  const e = value as Partial<Environment>
  return (
    typeof e.id === 'string' &&
    typeof e.name === 'string' &&
    Array.isArray(e.services) &&
    Array.isArray(e.auth)
  )
}

/**
 * Profiles of the previous version whose keychain entry must not survive the edit: the profile is gone,
 * changed kind, or (a login or exchange) now talks to another host.
 */
export function staleSecrets(
  previous: Environment | undefined,
  next: Environment,
): string[] {
  if (!previous) return []
  const baseOf = (env: Environment, profile: AuthProfile) =>
    profile.kind === 'login' || profile.kind === 'exchange'
      ? env.services.find((s) => s.id === profile.serviceId)?.baseUrl
      : undefined
  return previous.auth
    .filter((old) => {
      const now = next.auth.find((p) => p.id === old.id)
      return (
        !now ||
        now.kind !== old.kind ||
        baseOf(previous, old) !== baseOf(next, now)
      )
    })
    .map((p) => p.id)
}

/** The environments the user has set up, which one is active, kept in the app data folder. */
export class EnvironmentStore {
  private snapshot: EnvironmentsSnapshot = {
    environments: [],
    activeId: null,
    loaded: false,
  }
  private readonly listeners = new Set<() => void>()
  private queue: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly file: AppDataFile,
    private readonly tokens: TokenApi,
  ) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getSnapshot = () => this.snapshot

  get active(): Environment | undefined {
    return this.snapshot.environments.find(
      (e) => e.id === this.snapshot.activeId,
    )
  }

  async load(): Promise<void> {
    let environments: Environment[] = []
    let activeId: string | null = null
    try {
      const text = await this.file.read()
      if (text) {
        const parsed = JSON.parse(text) as Partial<FileContent>
        if (Array.isArray(parsed.environments)) {
          environments = parsed.environments.filter(looksLikeEnvironment)
        }
        if (typeof parsed.activeId === 'string') activeId = parsed.activeId
      }
    } catch {
      // a damaged file: start with no environments rather than refuse to start
    }
    if (!environments.some((e) => e.id === activeId)) {
      activeId = environments[0]?.id ?? null
    }
    this.set({ environments, activeId, loaded: true })
  }

  /** Adds or replaces (by id) an environment. Throws with the problems when it is not valid. */
  async save(environment: Environment): Promise<void> {
    const problems = validateEnvironment(environment)
    if (problems.length > 0) throw new Error(problems.join(' '))

    const previous = this.snapshot.environments.find(
      (e) => e.id === environment.id,
    )
    // Secrets that no longer mean what they did go before anything can read them again: a pasted key is
    // not a refresh token, and the refresh token of one host is not for another.
    for (const id of staleSecrets(previous, environment)) {
      await this.tokens.clear(environment.id, id).catch(() => undefined)
    }

    const environments = previous
      ? this.snapshot.environments.map((e) =>
          e.id === environment.id ? environment : e,
        )
      : [...this.snapshot.environments, environment]
    this.set({
      environments,
      activeId: this.snapshot.activeId ?? environment.id,
    })
    await this.persist()
  }

  async remove(id: string): Promise<void> {
    const gone = this.snapshot.environments.find((e) => e.id === id)
    const environments = this.snapshot.environments.filter((e) => e.id !== id)
    const activeId =
      this.snapshot.activeId === id
        ? (environments[0]?.id ?? null)
        : this.snapshot.activeId
    this.set({ environments, activeId })
    await this.persist()
    for (const profile of gone?.auth ?? []) {
      await this.tokens.clear(id, profile.id).catch(() => undefined)
    }
  }

  async setActive(id: string): Promise<void> {
    if (!this.snapshot.environments.some((e) => e.id === id)) return
    this.set({ activeId: id })
    await this.persist()
  }

  /** Resolves when everything changed so far is on disk. */
  flush(): Promise<unknown> {
    return this.queue
  }

  private persist(): Promise<unknown> {
    const content: FileContent = {
      version: 1,
      activeId: this.snapshot.activeId,
      environments: this.snapshot.environments,
    }
    const text = JSON.stringify(content, null, 2)
    this.queue = this.queue
      .catch(() => undefined)
      .then(() => this.file.write(text))
    return this.queue
  }

  private set(change: Partial<EnvironmentsSnapshot>) {
    this.snapshot = { ...this.snapshot, ...change }
    this.listeners.forEach((listener) => listener())
  }
}
