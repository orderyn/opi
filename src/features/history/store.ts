import { normalizeDraft } from '#/features/request/draft'
import type { RequestDraft } from '#/features/request/draft'
import { redactDraft } from '#/features/saved/redact'
import type { AppDataFile } from '#/lib/tauri'

export const HISTORY_LIMIT = 200
/** A body longer than this is not kept, so the file stays small. */
const MAX_BODY_CHARS = 20_000

export interface HistoryEntry {
  id: string
  /** Milliseconds since the epoch. */
  at: number
  environment: string
  serviceId: string
  operationKey: string
  method: string
  url: string
  /** Null when no answer came (offline, timeout, certificate). */
  status: number | null
  durationMs: number | null
  error?: string
  /** What was typed, with secrets blanked and `Authorization` shown as `Bearer ***`. Never the response. */
  draft: RequestDraft
}

export type NewHistoryEntry = Omit<HistoryEntry, 'id' | 'at'>

/** The last requests, newest first, kept in the app data folder. */
export class HistoryStore {
  private snapshot: HistoryEntry[] = []
  private readonly listeners = new Set<() => void>()
  private queue: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly file: AppDataFile,
    private readonly now: () => number = Date.now,
  ) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getSnapshot = () => this.snapshot

  async load(): Promise<void> {
    try {
      const text = await this.file.read()
      const parsed: unknown = text ? JSON.parse(text) : []
      this.set(
        Array.isArray(parsed)
          ? (parsed as HistoryEntry[]).map((e) => ({
              ...e,
              draft: normalizeDraft(e.draft),
            }))
          : [],
      )
    } catch {
      // a damaged or unreadable file: start with an empty history
      this.set([])
    }
  }

  add(entry: NewHistoryEntry): void {
    const { draft } = redactDraft(entry.draft, {
      authorizationMask: 'Bearer ***',
    })
    const stored: HistoryEntry = {
      ...entry,
      id: crypto.randomUUID(),
      at: this.now(),
      draft:
        draft.body.length > MAX_BODY_CHARS ? { ...draft, body: '' } : draft,
    }
    this.set([stored, ...this.snapshot].slice(0, HISTORY_LIMIT))
    this.persist()
  }

  /** Forgets the history of one environment, or of all of them. */
  clear(environment?: string): void {
    this.set(
      environment === undefined
        ? []
        : this.snapshot.filter((e) => e.environment !== environment),
    )
    this.persist()
  }

  /** Resolves when everything added so far is on disk. */
  flush(): Promise<unknown> {
    return this.queue
  }

  private persist() {
    const content = JSON.stringify(this.snapshot)
    this.queue = this.queue
      .catch(() => undefined)
      .then(() => this.file.write(content))
      .catch(() => undefined)
  }

  private set(entries: HistoryEntry[]) {
    this.snapshot = entries
    this.listeners.forEach((listener) => listener())
  }
}
