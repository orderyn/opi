import { useEffect, useState } from 'react'
import { History, Loader2, RefreshCw } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '#/components/ui/button'
import { Toaster } from '#/components/ui/sonner'
import { LOCAL_ENVIRONMENT } from '#/features/environments/model'
import { ChangesDialog } from './changes-dialog'
import { Explorer } from './explorer'
import type { Selection } from './explorer'
import { OperationView } from './operation-view'
import { startPolling } from './poller'
import { summarizeDiff } from './diff'
import { specStore, useSpecs } from './use-specs'

// One environment for now; the switcher comes with the environment settings.
const environment = LOCAL_ENVIRONMENT

export function SpecsShell() {
  const snapshot = useSpecs()
  const [selected, setSelected] = useState<Selection | null>(null)
  const [changesOpen, setChangesOpen] = useState(false)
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
        () => void specStore.refreshAll(),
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
  }, [])

  async function refreshNow() {
    setRefreshing(true)
    await specStore.refreshAll()
    setRefreshing(false)
  }

  const operation = selected
    ? snapshot.services[selected.serviceId]?.spec?.operations.find(
        (o) => o.key === selected.operationKey,
      )
    : undefined

  return (
    <div className="flex h-full">
      <aside className="flex w-96 shrink-0 flex-col gap-3 border-r bg-sidebar py-3 text-sidebar-foreground">
        <header className="flex items-center justify-between px-4">
          <div>
            <p className="text-xs text-sidebar-muted">Environment</p>
            <h1 className="font-heading text-lg leading-tight font-semibold">
              {environment.name}
            </h1>
          </div>
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => void refreshNow()}
            disabled={refreshing}
            aria-label="Refresh specs"
            title="Refresh specs"
          >
            {refreshing ? <Loader2 className="animate-spin" /> : <RefreshCw />}
          </Button>
        </header>

        <Explorer
          environment={environment}
          snapshot={snapshot}
          selected={selected}
          onSelect={setSelected}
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
          <OperationView
            environment={environment}
            serviceId={selected.serviceId}
            operation={operation}
          />
        ) : (
          <div className="flex h-full items-center justify-center p-8 text-sm text-muted-foreground">
            {selected
              ? 'This operation is no longer in the spec.'
              : 'Select an operation to see its details.'}
          </div>
        )}
      </main>

      <ChangesDialog
        open={changesOpen}
        onOpenChange={setChangesOpen}
        changes={snapshot.changes}
        onSelect={setSelected}
      />
      <Toaster />
    </div>
  )
}
