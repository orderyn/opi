import { useState } from 'react'
import { Download, Loader2, RefreshCw, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '#/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '#/components/ui/dialog'
import { updateStore, useUpdates } from './use-updates'

function percent(downloaded: number, total: number | null): number | null {
  return total ? Math.min(100, Math.round((downloaded / total) * 100)) : null
}

/** "Opi 0.1.1 is available", with the notes, the download progress and the restart. Never blocks anything. */
export function UpdateBanner() {
  const state = useUpdates()
  const [notesOpen, setNotesOpen] = useState(false)
  const { update, status } = state
  if (!update) return null
  if (status !== 'available' && status !== 'downloading' && status !== 'ready')
    return null
  if (status === 'available' && state.dismissed) return null

  async function install() {
    const problem = await updateStore.install()
    if (problem) toast.error(`The update could not be installed: ${problem}`)
  }

  async function restart() {
    const problem = await updateStore.relaunch()
    if (problem) toast.error(`Opi could not restart: ${problem}`)
  }

  const done = percent(
    state.progress?.downloaded ?? 0,
    state.progress?.total ?? null,
  )

  return (
    <div
      role="status"
      className="flex items-center gap-3 border-b bg-info-soft px-4 py-2 text-sm text-info"
    >
      <Download className="size-4 shrink-0" />
      {status === 'available' && (
        <>
          <span className="font-medium">Opi {update.version} is available</span>
          {update.notes && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setNotesOpen(true)}
            >
              View notes
            </Button>
          )}
          <span className="ml-auto flex items-center gap-1">
            <Button size="sm" onClick={() => void install()}>
              Update now
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Dismiss"
              onClick={() => updateStore.dismiss()}
            >
              <X />
            </Button>
          </span>
        </>
      )}
      {status === 'downloading' && (
        <>
          <Loader2 className="size-4 animate-spin" />
          <span className="font-medium">Downloading Opi {update.version}…</span>
          <div
            role="progressbar"
            aria-valuenow={done ?? undefined}
            aria-valuemin={0}
            aria-valuemax={100}
            className="h-2 max-w-64 flex-1 overflow-hidden rounded-full bg-info/20"
          >
            <div
              className="h-full bg-info transition-[width]"
              style={{ width: `${done ?? 10}%` }}
            />
          </div>
          {done !== null && <span className="tabular-nums">{done}%</span>}
        </>
      )}
      {status === 'ready' && (
        <>
          <span className="font-medium">
            Opi {update.version} is installed.
          </span>
          <span className="ml-auto">
            <Button size="sm" onClick={() => void restart()}>
              Restart now
            </Button>
          </span>
        </>
      )}

      <Dialog open={notesOpen} onOpenChange={setNotesOpen}>
        <DialogContent className="max-h-[80vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Opi {update.version}</DialogTitle>
            <DialogDescription>Release notes</DialogDescription>
          </DialogHeader>
          <pre className="font-sans text-sm whitespace-pre-wrap">
            {update.notes}
          </pre>
          <DialogFooter>
            <Button
              onClick={() => {
                setNotesOpen(false)
                void install()
              }}
            >
              Update now
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

/** The answer to a manual check that found nothing. */
export function UpToDateDialog() {
  const { upToDate } = useUpdates()
  return (
    <Dialog
      open={upToDate !== null}
      onOpenChange={(open) => !open && updateStore.clearUpToDate()}
    >
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>You&apos;re on the latest version</DialogTitle>
          <DialogDescription>Opi {upToDate} is up to date.</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button onClick={() => updateStore.clearUpToDate()}>OK</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** In Settings: the version, the automatic-check switch and a manual check. */
export function UpdatesSection({
  autoCheck,
  onAutoCheckChange,
  version,
  commit,
  buildDate,
}: {
  autoCheck: boolean
  onAutoCheckChange: (on: boolean) => void
  version: string
  commit: string
  buildDate: string
}) {
  const { status } = useUpdates()
  const [checking, setChecking] = useState(false)

  async function checkNow() {
    setChecking(true)
    const result = await updateStore.check({ manual: true })
    setChecking(false)
    if (result.kind === 'error')
      toast.error(`Could not check for updates: ${result.message}`)
  }

  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-sm font-semibold">About and updates</h3>
      <dl className="grid grid-cols-[5rem_1fr] gap-x-3 gap-y-1 text-xs">
        <dt className="text-muted-foreground">Version</dt>
        <dd className="font-mono">{version}</dd>
        <dt className="text-muted-foreground">Commit</dt>
        <dd className="font-mono">{commit}</dd>
        <dt className="text-muted-foreground">Built</dt>
        <dd className="font-mono">{buildDate}</dd>
      </dl>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={autoCheck}
          onChange={(e) => onAutoCheckChange(e.target.checked)}
        />
        Check for updates automatically
      </label>
      <div>
        <Button
          variant="outline"
          size="sm"
          disabled={checking || status === 'downloading'}
          onClick={() => void checkNow()}
        >
          {checking ? <Loader2 className="animate-spin" /> : <RefreshCw />}{' '}
          Check for updates
        </Button>
      </div>
    </section>
  )
}
