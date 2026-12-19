import { useEffect, useMemo, useState } from 'react'
import {
  History,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Settings,
} from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '#/components/ui/button'
import { Toaster } from '#/components/ui/sonner'
import { AuthDialog } from '#/features/auth/auth-dialog'
import { SessionButton } from '#/features/auth/session-button'
import { authStore, useAuth } from '#/features/auth/use-auth'
import { EnvironmentEditor } from '#/features/environments/environment-editor'
import { emptyEnvironment, makeId } from '#/features/environments/model'
import type { Environment } from '#/features/environments/model'
import { orderlynLocal } from '#/features/environments/presets'
import {
  environmentStore,
  useEnvironments,
} from '#/features/environments/use-environments'
import { HistoryList } from '#/features/history/history-list'
import type { HistoryEntry } from '#/features/history/store'
import { historyStore } from '#/features/history/use-history'
import { RequestPanel } from '#/features/request/request-panel'
import { requestKey } from '#/features/request/store'
import { requestStore } from '#/features/request/use-request-store'
import { RelinkDialog } from '#/features/saved/dialogs'
import { matchSaved } from '#/features/saved/match'
import { draftFromSaved } from '#/features/saved/model'
import { OrphanView } from '#/features/saved/orphan-view'
import { SavedList } from '#/features/saved/saved-list'
import { SettingsDialog } from '#/features/saved/settings-dialog'
import { savedStore, useSaved } from '#/features/saved/use-saved'
import { readAutoCheck, startUpdateChecks } from '#/features/updates/store'
import { UpToDateDialog, UpdateBanner } from '#/features/updates/update-banner'
import { updateStore } from '#/features/updates/use-updates'
import type { ParsedOperation } from '#/lib/openapi/types'
import { cn } from '#/lib/utils'
import { ChangesDialog } from './changes-dialog'
import { summarizeDiff } from './diff'
import { Explorer } from './explorer'
import type { SavedChild, Selection } from './explorer'
import { startPolling } from './poller'
import { specStore, useSpecs } from './use-specs'

type SidebarTab = 'explorer' | 'saved' | 'history'
const TABS: { id: SidebarTab; label: string }[] = [
  { id: 'explorer', label: 'Explorer' },
  { id: 'saved', label: 'Saved' },
  { id: 'history', label: 'History' },
]

function EnvironmentShell({
  environment,
  environments,
  onSwitch,
  onNew,
  onEdit,
}: {
  environment: Environment
  environments: Environment[]
  onSwitch: (id: string) => void
  onNew: () => void
  onEdit: () => void
}) {
  const serviceName = (id: string) =>
    environment.services.find((s) => s.id === id)?.name ?? id
  const snapshot = useSpecs()
  const saved = useSaved()
  const [tab, setTab] = useState<SidebarTab>('explorer')
  const [selected, setSelected] = useState<Selection | null>(null)
  const [orphanPath, setOrphanPath] = useState<string | null>(null)
  const [relinkPath, setRelinkPath] = useState<string | null>(null)
  const [changesOpen, setChangesOpen] = useState(false)
  const [authOpen, setAuthOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const auth = useAuth()
  const [refreshing, setRefreshing] = useState(false)

  useEffect(() => {
    let cancelled = false
    let stopPolling: (() => void) | undefined

    const stopListening = specStore.onChange((event) => {
      toast(summarizeDiff(event.serviceName, event.diff), {
        duration: 10_000,
        action: { label: 'View changes', onClick: () => setChangesOpen(true) },
      })
    })

    // Polling starts once the cached specs are in and the first fetch is done,
    // so the first poll does not repeat it.
    void specStore.setEnvironment(environment).then(() => {
      if (cancelled) return
      stopPolling = startPolling(
        () => void specStore.pollAll(),
        environment.pollIntervalSeconds * 1000,
        undefined,
        false,
      )
    })

    return () => {
      cancelled = true
      stopListening()
      stopPolling?.()
    }
  }, [environment])

  // Sessions and saved secrets of this environment come back from the keychain.
  useEffect(() => {
    void authStore.setEnvironment(environment)
  }, [environment])

  // Saved requests and history come from disk.
  useEffect(() => {
    void savedStore.load()
    void historyStore.load()
  }, [])

  // Tell the user when a token could not be renewed, wherever they are in the app.
  useEffect(() => {
    if (auth.notice) toast.warning(auth.notice)
  }, [auth.notice])

  const operationsByService = useMemo(() => {
    const map: Record<string, ParsedOperation[] | undefined> = {}
    for (const service of environment.services) {
      map[service.id] = snapshot.services[service.id]?.spec?.operations
    }
    return map
  }, [environment, snapshot.services])

  // A spec change that renamed an operation updates the saved files quietly (DESIGN.md 4.5).
  useEffect(() => {
    if (saved.loaded) void savedStore.syncOperations(operationsByService)
  }, [operationsByService, saved.loaded, saved.items.length])

  const savedByOperation = useMemo(() => {
    const map: Record<string, SavedChild[]> = {}
    for (const item of saved.items) {
      const request = item.saved
      const operations = request
        ? operationsByService[request.service]
        : undefined
      if (!request || !operations) continue
      const match = matchSaved(request, operations)
      if (match.kind !== 'matched') continue
      const key = `${request.service}|${match.operation.key}`
      map[key] = [...(map[key] ?? []), { path: item.path, name: request.name }]
    }
    return map
  }, [saved.items, operationsByService])

  async function refreshNow() {
    setRefreshing(true)
    await specStore.refreshAll()
    setRefreshing(false)
  }

  function select(selection: Selection) {
    setOrphanPath(null)
    setSelected(selection)
  }

  /** Shows an operation with the given values typed in. */
  function openOperation(
    serviceId: string,
    operation: ParsedOperation,
    load?: (key: string) => void,
  ) {
    const key = requestKey(environment.id, serviceId, operation.key)
    requestStore.ensure(key, operation, environment.auth[0]?.id)
    load?.(key)
    select({ serviceId, operationKey: operation.key })
  }

  function openSaved(path: string) {
    const item = savedStore.find(path)
    const request = item?.saved
    if (!request) {
      toast.error('This file is not a readable saved request.')
      return
    }
    const operations = operationsByService[request.service]
    const match = operations ? matchSaved(request, operations) : undefined
    if (match?.kind === 'matched') {
      const { operation } = match
      openOperation(request.service, operation, (key) =>
        requestStore.loadDraft(
          key,
          operation,
          draftFromSaved(request, operation),
          path,
        ),
      )
    } else {
      setSelected(null)
      setOrphanPath(path)
    }
  }

  function openHistory(entry: HistoryEntry) {
    const operation = operationsByService[entry.serviceId]?.find(
      (o) => o.key === entry.operationKey,
    )
    if (!operation) {
      toast.error('This operation is no longer in the spec.')
      return
    }
    openOperation(entry.serviceId, operation, (key) =>
      requestStore.loadDraft(key, operation, entry.draft),
    )
  }

  const operation = selected
    ? operationsByService[selected.serviceId]?.find(
        (o) => o.key === selected.operationKey,
      )
    : undefined
  const orphan = orphanPath ? savedStore.find(orphanPath) : undefined
  const orphanRequest = orphan?.saved ?? undefined
  const activeSavedPath = selected
    ? requestStore.getSnapshot()[
        requestKey(environment.id, selected.serviceId, selected.operationKey)
      ]?.savedPath
    : (orphanPath ?? undefined)

  return (
    <div className="flex h-full">
      <aside className="flex w-96 shrink-0 flex-col gap-3 border-r bg-sidebar py-3 text-sidebar-foreground">
        <header className="flex items-center justify-between px-4">
          <div className="min-w-0 flex-1">
            <label
              htmlFor="environment-switch"
              className="text-xs text-sidebar-muted"
            >
              Environment
            </label>
            <select
              id="environment-switch"
              value={environment.id}
              onChange={(e) => onSwitch(e.target.value)}
              className="block w-full truncate rounded-lg bg-transparent font-heading text-lg leading-tight font-semibold outline-none focus-visible:ring-3 focus-visible:ring-ring/30"
            >
              {environments.map((env) => (
                <option key={env.id} value={env.id}>
                  {env.name}
                </option>
              ))}
            </select>
          </div>
          <div className="flex gap-1">
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={onEdit}
              aria-label="Edit environment"
              title="Edit environment"
            >
              <Pencil />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={onNew}
              aria-label="New environment"
              title="New environment"
            >
              <Plus />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => void refreshNow()}
              disabled={refreshing}
              aria-label="Refresh specs"
              title="Refresh specs"
            >
              {refreshing ? (
                <Loader2 className="animate-spin" />
              ) : (
                <RefreshCw />
              )}
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => setSettingsOpen(true)}
              aria-label="Settings"
              title="Settings"
            >
              <Settings />
            </Button>
          </div>
        </header>

        <div
          role="tablist"
          className="mx-3 flex rounded-full bg-sidebar-accent p-0.5"
        >
          {TABS.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={cn(
                'flex-1 rounded-full px-3 py-1 text-xs font-medium transition-colors',
                tab === id
                  ? 'bg-sidebar text-sidebar-foreground shadow-sm'
                  : 'text-sidebar-muted hover:text-sidebar-foreground',
              )}
            >
              {label}
              {id === 'saved' && saved.items.length > 0 && (
                <span className="ml-1 tabular-nums">{saved.items.length}</span>
              )}
            </button>
          ))}
        </div>

        {tab === 'explorer' && (
          <Explorer
            environment={environment}
            snapshot={snapshot}
            selected={selected}
            onSelect={select}
            savedByOperation={savedByOperation}
            onOpenSaved={openSaved}
            onToggleSync={(serviceId, on) =>
              specStore.setAutoSync(serviceId, on)
            }
          />
        )}
        {tab === 'saved' && (
          <SavedList
            items={saved.items}
            operationsByService={operationsByService}
            serviceName={serviceName}
            activePath={activeSavedPath}
            onOpen={openSaved}
          />
        )}
        {tab === 'history' && (
          <HistoryList
            environmentId={environment.id}
            serviceName={serviceName}
            onOpen={openHistory}
          />
        )}

        <SessionButton
          profiles={environment.auth}
          onClick={() => setAuthOpen(true)}
        />

        {snapshot.changes.length > 0 && (
          <button
            type="button"
            onClick={() => setChangesOpen(true)}
            className="mx-3 flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs text-sidebar-muted hover:bg-sidebar-accent"
          >
            <History className="size-3.5" />
            {snapshot.changes.length} spec change
            {snapshot.changes.length === 1 ? '' : 's'} this session
          </button>
        )}
      </aside>

      <main className="min-w-0 flex-1 overflow-y-auto">
        {selected && operation ? (
          <RequestPanel
            environment={environment}
            serviceId={selected.serviceId}
            operation={operation}
            onOpenAuth={() => setAuthOpen(true)}
          />
        ) : orphanRequest ? (
          <OrphanView
            saved={orphanRequest}
            specAvailable={
              operationsByService[orphanRequest.service] !== undefined
            }
            onRelink={() => setRelinkPath(orphanPath)}
          />
        ) : (
          <div className="flex h-full items-center justify-center p-8 text-sm text-muted-foreground">
            {selected
              ? 'This operation is no longer in the spec.'
              : 'Select an operation to see its details.'}
          </div>
        )}
      </main>

      {relinkPath && orphanRequest && (
        <RelinkDialog
          open
          operations={operationsByService[orphanRequest.service] ?? []}
          onCancel={() => setRelinkPath(null)}
          onPick={(picked) => {
            const path = relinkPath
            setRelinkPath(null)
            void savedStore
              .relink(path, picked)
              .then(() => openSaved(path))
              .catch((error: unknown) =>
                toast.error(`Could not re-link: ${String(error)}`),
              )
          }}
        />
      )}
      <AuthDialog
        open={authOpen}
        onOpenChange={setAuthOpen}
        environment={environment}
        operationsByService={operationsByService}
      />
      <SettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} />
      <ChangesDialog
        open={changesOpen}
        onOpenChange={setChangesOpen}
        changes={snapshot.changes}
        onSelect={select}
      />
    </div>
  )
}

function EmptyState({
  onNew,
  onPreset,
}: {
  onNew: () => void
  onPreset: () => void
}) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 p-8 text-center">
      <h1 className="font-heading text-2xl font-semibold">Welcome to Opi</h1>
      <p className="max-w-md text-sm text-muted-foreground">
        Opi reads the OpenAPI spec of each service you point it at, live, and
        lets you send any of its requests. Start by describing an environment:
        the services, and how to sign in to them.
      </p>
      <div className="flex gap-2">
        <Button onClick={onNew}>
          <Plus /> New environment
        </Button>
        <Button variant="outline" onClick={onPreset}>
          Orderlyn local preset
        </Button>
      </div>
    </div>
  )
}

export function SpecsShell() {
  const { environments, activeId, loaded } = useEnvironments()
  const [editing, setEditing] = useState<'new' | 'edit' | null>(null)

  useEffect(() => {
    void environmentStore.load()
  }, [])

  // Look for a new Opi shortly after start and every few hours, unless switched off in Settings.
  useEffect(
    () =>
      startUpdateChecks(updateStore, {
        isEnabled: () => readAutoCheck(localStorage),
      }),
    [],
  )

  const environment = environments.find((e) => e.id === activeId)
  const taken = environments.map((e) => e.id)

  async function save(next: Environment) {
    const id = editing === 'new' ? makeId(next.name, taken) : next.id
    await environmentStore.save({ ...next, id })
    if (editing === 'new') await environmentStore.setActive(id)
    setEditing(null)
  }

  async function usePreset() {
    const preset = orderlynLocal()
    const id = makeId(preset.id, taken)
    await environmentStore.save({ ...preset, id })
    await environmentStore.setActive(id)
  }

  return (
    <div className="flex h-full flex-col">
      <UpdateBanner />
      <div className="min-h-0 flex-1">
        {!loaded ? null : environment ? (
          <EnvironmentShell
            key={environment.id}
            environment={environment}
            environments={environments}
            onSwitch={(id) => void environmentStore.setActive(id)}
            onNew={() => setEditing('new')}
            onEdit={() => setEditing('edit')}
          />
        ) : (
          <EmptyState
            onNew={() => setEditing('new')}
            onPreset={() => void usePreset()}
          />
        )}
      </div>
      {editing && (
        <EnvironmentEditor
          key={editing === 'new' ? 'editor-new' : `editor-${environment?.id}`}
          open
          initial={
            editing === 'edit' && environment
              ? environment
              : emptyEnvironment('', taken)
          }
          onSave={save}
          onDelete={
            editing === 'edit' && environment
              ? async () => {
                  await environmentStore.remove(environment.id)
                  setEditing(null)
                }
              : undefined
          }
          onCancel={() => setEditing(null)}
        />
      )}
      <UpToDateDialog />
      <Toaster />
    </div>
  )
}
