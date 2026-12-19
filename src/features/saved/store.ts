import type { ParsedOperation } from '#/lib/openapi/types'
import type { WorkspaceApi, WorkspaceInfo } from '#/lib/tauri'
import { matchSaved, refreshedOperation } from './match'
import { fileNameFor, parseSaved, serializeSaved } from './model'
import type { SavedRequest } from './model'

export interface SavedItem {
  /** Relative to the workspace: the file's identity. */
  path: string
  /** Null when the file could not be read as a saved request. */
  saved: SavedRequest | null
  error?: string
}

export interface SavedSnapshot {
  items: SavedItem[]
  workspace: WorkspaceInfo | null
  loaded: boolean
  /** A problem with the workspace folder itself, e.g. it cannot be read. */
  error: string | null
}

/** The saved requests of the workspace folder, kept in step with what is on disk and with the live specs. */
export class SavedStore {
  private snapshot: SavedSnapshot = {
    items: [],
    workspace: null,
    loaded: false,
    error: null,
  }
  private readonly listeners = new Set<() => void>()
  /** Writes happen one after the other, so a quick save-then-rename cannot interleave. */
  private queue: Promise<unknown> = Promise.resolve()

  constructor(private readonly api: WorkspaceApi) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getSnapshot = () => this.snapshot

  async load(): Promise<void> {
    try {
      const [workspace, files] = await Promise.all([
        this.api.info(),
        this.api.list(),
      ])
      const items = files.map((file): SavedItem => {
        const parsed = parseSaved(file.content)
        return parsed.ok
          ? { path: file.path, saved: parsed.saved }
          : { path: file.path, saved: null, error: parsed.error }
      })
      this.patch({ items, workspace, loaded: true, error: null })
    } catch (error) {
      this.patch({ loaded: true, error: String(error) })
    }
  }

  find(path: string): SavedItem | undefined {
    return this.snapshot.items.find((i) => i.path === path)
  }

  /** Writes a request as a new file (when `path` is not given) or over its own file. Returns the path. */
  async save(saved: SavedRequest, path?: string): Promise<string> {
    const target = path ?? this.newPath(saved)
    await this.write(target, saved)
    return target
  }

  /** Renames the request and its file. Returns the new path. */
  async rename(path: string, name: string): Promise<string> {
    const item = this.find(path)
    if (!item?.saved) throw new Error('This saved request cannot be read.')
    const saved = { ...item.saved, name }
    const next = this.newPath(saved, path)
    await this.write(next, saved)
    if (next !== path) await this.remove(path)
    return next
  }

  async duplicate(path: string): Promise<string> {
    const item = this.find(path)
    if (!item?.saved) throw new Error('This saved request cannot be read.')
    const saved = { ...item.saved, name: `${item.saved.name} copy` }
    return this.save(saved)
  }

  async remove(path: string): Promise<void> {
    await this.enqueue(() => this.api.remove(path))
    this.patch({ items: this.snapshot.items.filter((i) => i.path !== path) })
  }

  /** Points a request at another operation of its service ("Re-link to operation…"). */
  async relink(path: string, operation: ParsedOperation): Promise<void> {
    const item = this.find(path)
    if (!item?.saved) throw new Error('This saved request cannot be read.')
    await this.write(path, {
      ...item.saved,
      operation: {
        operationId: operation.operationId,
        method: operation.method,
        path: operation.path,
      },
    })
  }

  /**
   * After a spec change: a request that still matches an operation, but under a changed
   * operationId (or moved path), gets its file updated quietly. Orphans are left as they are.
   */
  async syncOperations(
    operationsByService: Record<string, ParsedOperation[] | undefined>,
  ): Promise<void> {
    for (const item of this.snapshot.items) {
      const operations = item.saved
        ? operationsByService[item.saved.service]
        : undefined
      if (!item.saved || !operations) continue
      const match = matchSaved(item.saved, operations)
      if (match.kind !== 'matched') continue
      const updated = refreshedOperation(item.saved, match.operation)
      if (updated) await this.write(item.path, updated)
    }
  }

  async chooseWorkspace(): Promise<boolean> {
    const chosen = await this.api.choose()
    if (!chosen) return false
    await this.load()
    return true
  }

  async resetWorkspace(): Promise<void> {
    await this.api.reset()
    await this.load()
  }

  private newPath(saved: SavedRequest, keep?: string): string {
    const taken = new Set(this.snapshot.items.map((i) => i.path))
    if (keep) taken.delete(keep)
    const wanted = fileNameFor(saved.service, saved.name, taken)
    return wanted
  }

  private async write(path: string, saved: SavedRequest): Promise<void> {
    await this.enqueue(() => this.api.write(path, serializeSaved(saved)))
    const items = this.snapshot.items.filter((i) => i.path !== path)
    items.push({ path, saved })
    items.sort((a, b) => a.path.localeCompare(b.path))
    this.patch({ items })
  }

  private enqueue<T>(work: () => Promise<T>): Promise<T> {
    const run = this.queue.then(work, work)
    this.queue = run.catch(() => undefined)
    return run
  }

  private patch(change: Partial<SavedSnapshot>) {
    this.snapshot = { ...this.snapshot, ...change }
    this.listeners.forEach((listener) => listener())
  }
}
