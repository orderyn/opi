import { parseSpec } from '#/lib/openapi/parse'
import type { ParsedSpec } from '#/lib/openapi/types'
import { describeError } from '#/lib/tauri'
import type { SendFn } from '#/lib/tauri'
import { specUrl } from '#/features/environments/model'
import type { Environment, ServiceConfig } from '#/features/environments/model'
import type { SpecCache } from './cache'
import { diffSpecs, isEmptyDiff } from './diff'
import type { SpecDiff } from './diff'
import { sha256Hex } from './hash'
import { noSyncPreferences } from './sync-preferences'
import type { SyncPreferences } from './sync-preferences'

/**
 * - loading: nothing fetched yet (the cached spec, if any, is already shown)
 * - live:    the last fetch succeeded
 * - offline: the fetch failed; the last good spec stays, marked stale
 * - no-spec: the service answered 404 on its spec path
 * - error:   the response is not a usable OpenAPI document; the last good spec stays
 */
export type ServiceStatus = 'loading' | 'live' | 'offline' | 'no-spec' | 'error'

export interface ServiceSpecState {
  serviceId: string
  status: ServiceStatus
  spec: ParsedSpec | null
  /** SHA-256 of the raw body of `spec`. */
  hash: string | null
  /** When `spec` was last confirmed live (ms since epoch): "stale since" while offline. */
  lastSeenAt: number | null
  message: string | null
  /** False when the user switched automatic sync off: only the refresh button fetches this service. */
  autoSync: boolean
}

export type OperationMark = 'new' | 'changed'

export interface ChangeEvent {
  id: number
  serviceId: string
  serviceName: string
  at: number
  diff: SpecDiff
}

export interface SpecsSnapshot {
  environmentId: string | null
  services: Record<string, ServiceSpecState | undefined>
  /** Operations that appeared or changed during this session, per service, by operation key. */
  marks: Record<string, Record<string, OperationMark> | undefined>
  changes: ChangeEvent[]
}

export interface SpecStoreDeps {
  send: SendFn
  cache: SpecCache
  now?: () => number
  syncPreferences?: SyncPreferences
}

const FETCH_TIMEOUT_MS = 10_000
// What Caddy answers while the service behind it is down or starting.
const GATEWAY_STATUSES = new Set([502, 503, 504])

const EMPTY: SpecsSnapshot = {
  environmentId: null,
  services: {},
  marks: {},
  changes: [],
}

/** Framework-free so it can be tested without React; the hooks read it via subscribe/getSnapshot. */
export class SpecStore {
  private readonly send: SendFn
  private readonly cache: SpecCache
  private readonly now: () => number
  private readonly syncPreferences: SyncPreferences
  // Services of the active environment whose automatic sync is switched off.
  private autoSyncOff = new Set<string>()

  private snapshot: SpecsSnapshot = EMPTY
  private environment: Environment | null = null
  // Bumped on every environment switch, so a fetch that was in flight for the old one is dropped.
  private generation = 0
  private nextChangeId = 1
  private readonly inFlight = new Map<string, Promise<void>>()
  // Raw body of each service's current spec: only needed to write the cache, so not in the snapshot.
  private readonly bodies = new Map<string, string>()
  private readonly listeners = new Set<() => void>()
  private readonly changeListeners = new Set<(event: ChangeEvent) => void>()

  constructor(deps: SpecStoreDeps) {
    this.send = deps.send
    this.cache = deps.cache
    this.now = deps.now ?? Date.now
    this.syncPreferences = deps.syncPreferences ?? noSyncPreferences
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getSnapshot = () => this.snapshot

  /** Called for every detected change, e.g. to show a toast. */
  onChange(listener: (event: ChangeEvent) => void) {
    this.changeListeners.add(listener)
    return () => this.changeListeners.delete(listener)
  }

  /** Switches environment: resets the state, shows the cached specs, then fetches live ones. */
  async setEnvironment(environment: Environment): Promise<void> {
    const generation = ++this.generation
    this.environment = environment
    this.inFlight.clear()
    this.bodies.clear()

    const known = new Set(environment.services.map((s) => s.id))
    this.autoSyncOff = new Set(
      this.syncPreferences.getOff(environment.id).filter((id) => known.has(id)),
    )

    const services: Record<string, ServiceSpecState> = {}
    for (const service of environment.services) {
      services[service.id] = emptyState(
        service.id,
        !this.autoSyncOff.has(service.id),
      )
    }
    this.snapshot = {
      environmentId: environment.id,
      services,
      marks: {},
      changes: [],
    }
    this.emit()

    await Promise.all(
      environment.services.map((s) =>
        this.loadCached(environment, s, generation),
      ),
    )
    await this.pollAll()
  }

  /** The refresh button: every service, also the ones whose automatic sync is off. */
  refreshAll(): Promise<void> {
    const environment = this.environment
    if (!environment) return Promise.resolve()
    return Promise.all(
      environment.services.map((s) => this.refresh(s.id)),
    ).then(() => undefined)
  }

  /** The automatic sync (start and timer): only the services whose automatic sync is on. */
  pollAll(): Promise<void> {
    const environment = this.environment
    if (!environment) return Promise.resolve()
    return Promise.all(
      environment.services
        .filter((s) => !this.autoSyncOff.has(s.id))
        .map((s) => this.refresh(s.id)),
    ).then(() => undefined)
  }

  /** Switches the automatic sync of one service. Switching it on fetches the service straight away. */
  setAutoSync(serviceId: string, on: boolean): void {
    const environment = this.environment
    if (!environment?.services.some((s) => s.id === serviceId)) return
    if (on === !this.autoSyncOff.has(serviceId)) return
    if (on) this.autoSyncOff.delete(serviceId)
    else this.autoSyncOff.add(serviceId)
    this.syncPreferences.setOff(environment.id, [...this.autoSyncOff])
    this.patchService(serviceId, { autoSync: on })
    if (on) void this.refresh(serviceId)
  }

  /** One fetch per service at a time: a poll that arrives while one is running joins it. */
  refresh(serviceId: string): Promise<void> {
    const environment = this.environment
    const service = environment?.services.find((s) => s.id === serviceId)
    if (!environment || !service) return Promise.resolve()

    const running = this.inFlight.get(serviceId)
    if (running) return running

    const generation = this.generation
    const promise = this.fetchSpec(environment, service, generation).finally(
      () => {
        if (this.generation === generation) this.inFlight.delete(serviceId)
      },
    )
    this.inFlight.set(serviceId, promise)
    return promise
  }

  private async loadCached(
    environment: Environment,
    service: ServiceConfig,
    generation: number,
  ) {
    const cached = await this.cache.get(environment.id, service.id)
    if (!cached || generation !== this.generation) return
    try {
      const spec = await parseSpec(cached.body)
      const hash = await sha256Hex(cached.body)
      if (generation !== this.generation) return
      this.bodies.set(service.id, cached.body)
      this.patchService(service.id, {
        spec,
        hash,
        lastSeenAt: cached.fetchedAt,
      })
    } catch {
      // a cache entry from an older Opi that no longer parses: ignore it
    }
  }

  private async fetchSpec(
    environment: Environment,
    service: ServiceConfig,
    generation: number,
  ) {
    let outcome: Outcome
    try {
      outcome = await this.fetchOutcome(specUrl(service))
    } catch (error) {
      outcome = { kind: 'offline', message: describeError(error) }
    }
    if (generation !== this.generation) return

    const state = this.snapshot.services[service.id]
    switch (outcome.kind) {
      case 'offline': {
        const wasLive = state?.status === 'live'
        this.patchService(service.id, {
          status: 'offline',
          message: outcome.message,
        })
        // Persist the time the spec was last good, so "stale since" survives a restart.
        if (wasLive) await this.persist(environment, service)
        return
      }
      case 'no-spec':
        this.bodies.delete(service.id)
        this.patchService(service.id, {
          status: 'no-spec',
          spec: null,
          hash: null,
          lastSeenAt: null,
          message: null,
        })
        return
      case 'error':
        this.patchService(service.id, {
          status: 'error',
          message: outcome.message,
        })
        return
      case 'spec':
        await this.acceptBody(environment, service, generation, outcome.body)
    }
  }

  private async fetchOutcome(url: string): Promise<Outcome> {
    const response = await this.send({
      method: 'GET',
      url,
      headers: [['accept', 'application/json']],
      timeoutMs: FETCH_TIMEOUT_MS,
    })
    if (response.status === 404) return { kind: 'no-spec' }
    if (GATEWAY_STATUSES.has(response.status)) {
      return { kind: 'offline', message: `Gateway answered ${response.status}` }
    }
    if (response.status < 200 || response.status >= 300) {
      return { kind: 'error', message: `HTTP ${response.status}` }
    }
    if (response.bodyIsBase64) {
      return { kind: 'error', message: 'The response is not text' }
    }
    return { kind: 'spec', body: response.body }
  }

  private async acceptBody(
    environment: Environment,
    service: ServiceConfig,
    generation: number,
    body: string,
  ) {
    const hash = await sha256Hex(body)
    const before = this.snapshot.services[service.id]
    const now = this.now()

    if (hash === before?.hash && before.spec) {
      this.patchService(service.id, {
        status: 'live',
        lastSeenAt: now,
        message: null,
      })
      return
    }

    let spec: ParsedSpec
    try {
      spec = await parseSpec(body)
    } catch (error) {
      if (generation !== this.generation) return
      this.patchService(service.id, {
        status: 'error',
        message: error instanceof Error ? error.message : String(error),
      })
      return
    }
    if (generation !== this.generation) return

    const diff = before?.spec ? diffSpecs(before.spec, spec) : null
    this.patchService(service.id, {
      status: 'live',
      spec,
      hash,
      lastSeenAt: now,
      message: null,
    })
    this.bodies.set(service.id, body)
    if (diff && !isEmptyDiff(diff)) this.recordChange(service, diff, now)

    await this.persist(environment, service)
  }

  private async persist(environment: Environment, service: ServiceConfig) {
    const body = this.bodies.get(service.id)
    const lastSeenAt = this.snapshot.services[service.id]?.lastSeenAt
    if (body === undefined || lastSeenAt === null || lastSeenAt === undefined) {
      return
    }
    await this.cache.set(environment.id, service.id, {
      fetchedAt: lastSeenAt,
      body,
    })
  }

  private recordChange(service: ServiceConfig, diff: SpecDiff, at: number) {
    const marks = { ...(this.snapshot.marks[service.id] ?? {}) }
    for (const op of diff.removed) delete marks[op.key]
    for (const op of diff.changed) marks[op.key] ??= 'changed'
    for (const op of diff.added) marks[op.key] = 'new'

    const event: ChangeEvent = {
      id: this.nextChangeId++,
      serviceId: service.id,
      serviceName: service.name,
      at,
      diff,
    }
    this.snapshot = {
      ...this.snapshot,
      marks: { ...this.snapshot.marks, [service.id]: marks },
      changes: [event, ...this.snapshot.changes],
    }
    this.emit()
    this.changeListeners.forEach((listener) => listener(event))
  }

  private patchService(serviceId: string, patch: Partial<ServiceSpecState>) {
    const current = this.snapshot.services[serviceId]
    if (!current) return
    this.snapshot = {
      ...this.snapshot,
      services: {
        ...this.snapshot.services,
        [serviceId]: { ...current, ...patch },
      },
    }
    this.emit()
  }

  private emit() {
    this.listeners.forEach((listener) => listener())
  }
}

type Outcome =
  | { kind: 'spec'; body: string }
  | { kind: 'no-spec' }
  | { kind: 'offline'; message: string }
  | { kind: 'error'; message: string }

function emptyState(serviceId: string, autoSync: boolean): ServiceSpecState {
  return {
    serviceId,
    status: 'loading',
    spec: null,
    hash: null,
    lastSeenAt: null,
    message: null,
    autoSync,
  }
}
