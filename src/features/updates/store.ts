import { describeError } from '#/lib/tauri'

export interface AvailableUpdate {
  version: string
  /** The release notes, as the release page has them (Markdown text). */
  notes: string | null
  date: string | null
}

export interface Progress {
  downloaded: number
  /** Null when the server did not say how big the download is. */
  total: number | null
}

/** A found update that can be installed. */
export interface UpdateHandle extends AvailableUpdate {
  install: (onProgress: (progress: Progress) => void) => Promise<void>
}

export interface UpdateDeps {
  check: () => Promise<UpdateHandle | null>
  relaunch: () => Promise<void>
  currentVersion: () => Promise<string>
}

export type UpdateStatus =
  'idle' | 'checking' | 'available' | 'downloading' | 'ready'

export interface UpdateSnapshot {
  status: UpdateStatus
  update: AvailableUpdate | null
  progress: Progress | null
  /** The banner was closed for this version; the next manual check shows it again. */
  dismissed: boolean
  /** Set by a manual check that found nothing: the version that is current. */
  upToDate: string | null
}

export type CheckResult =
  | { kind: 'available'; update: AvailableUpdate }
  | { kind: 'none'; version: string }
  | { kind: 'error'; message: string }

const IDLE: UpdateSnapshot = {
  status: 'idle',
  update: null,
  progress: null,
  dismissed: false,
  upToDate: null,
}

/**
 * Looks for a newer Opi, downloads and installs it. Automatic checks stay silent: they never report "up to
 * date" or an error (offline is normal); a manual check says what it found either way.
 */
export class UpdateStore {
  private snapshot: UpdateSnapshot = IDLE
  private handle: UpdateHandle | null = null
  private readonly listeners = new Set<() => void>()

  constructor(private readonly deps: UpdateDeps) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getSnapshot = () => this.snapshot

  async check({ manual }: { manual: boolean }): Promise<CheckResult> {
    const { status } = this.snapshot
    if (
      status === 'checking' ||
      status === 'downloading' ||
      status === 'ready'
    ) {
      return this.current()
    }
    const before = this.snapshot
    this.patch({ status: 'checking' })
    try {
      const found = await this.deps.check()
      if (found) {
        this.handle = found
        const { install: _install, ...update } = found
        this.patch({
          status: 'available',
          update,
          // a version the user already closed stays closed until they ask again
          dismissed: manual
            ? false
            : this.snapshot.dismissed &&
              before.update?.version === found.version,
        })
        return { kind: 'available', update }
      }
      const version = await this.deps.currentVersion()
      this.patch({ ...IDLE, upToDate: manual ? version : null })
      return { kind: 'none', version }
    } catch (error) {
      this.patch({
        status: before.status === 'checking' ? 'idle' : before.status,
      })
      return { kind: 'error', message: describeError(error) }
    }
  }

  /** Downloads and installs the found update. Returns an error message, or null. */
  async install(): Promise<string | null> {
    const handle = this.handle
    if (!handle || this.snapshot.status !== 'available') return null
    this.patch({
      status: 'downloading',
      progress: { downloaded: 0, total: null },
    })
    try {
      await handle.install((progress) => this.patch({ progress }))
      this.patch({ status: 'ready', progress: null })
      return null
    } catch (error) {
      this.patch({ status: 'available', progress: null })
      return describeError(error)
    }
  }

  async relaunch(): Promise<string | null> {
    try {
      await this.deps.relaunch()
      return null
    } catch (error) {
      return describeError(error)
    }
  }

  dismiss() {
    this.patch({ dismissed: true })
  }

  clearUpToDate() {
    this.patch({ upToDate: null })
  }

  private current(): CheckResult {
    const { update } = this.snapshot
    return update
      ? { kind: 'available', update }
      : { kind: 'error', message: 'A check is already running' }
  }

  private patch(change: Partial<UpdateSnapshot>) {
    this.snapshot = { ...this.snapshot, ...change }
    this.listeners.forEach((listener) => listener())
  }
}

export interface ScheduleOptions {
  isEnabled: () => boolean
  firstDelayMs?: number
  intervalMs?: number
}

/** The automatic checks: once shortly after start, then every few hours. Returns a stop function. */
export function startUpdateChecks(
  store: Pick<UpdateStore, 'check'>,
  {
    isEnabled,
    firstDelayMs = 10_000,
    intervalMs = 6 * 60 * 60 * 1000,
  }: ScheduleOptions,
): () => void {
  const run = () => {
    if (isEnabled()) void store.check({ manual: false })
  }
  const first = setTimeout(run, firstDelayMs)
  const every = setInterval(run, intervalMs)
  return () => {
    clearTimeout(first)
    clearInterval(every)
  }
}

const AUTO_KEY = 'opi.updates.auto'

/** "Check for updates automatically": on unless the user turned it off. */
export function readAutoCheck(storage: Pick<Storage, 'getItem'>): boolean {
  return storage.getItem(AUTO_KEY) !== 'off'
}

export function writeAutoCheck(
  storage: Pick<Storage, 'setItem'>,
  on: boolean,
): void {
  storage.setItem(AUTO_KEY, on ? 'on' : 'off')
}
