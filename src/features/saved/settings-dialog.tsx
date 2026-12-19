import { useState } from 'react'
import { FolderOpen } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '#/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '#/components/ui/dialog'
import { UpdatesSection } from '#/features/updates/update-banner'
import { useAppVersion, useAutoCheck } from '#/features/updates/use-preferences'
import { BUILD_INFO } from '#/lib/build-info'
import { savedStore, useSaved } from './use-saved'

/** Where saved requests live. Changing it loads the requests of the new folder; files are not moved. */
export function SettingsDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const version = useAppVersion()
  const [autoCheck, setAutoCheck] = useAutoCheck()
  const { workspace, items, error } = useSaved()
  const [busy, setBusy] = useState(false)

  async function run(work: () => Promise<unknown>) {
    setBusy(true)
    try {
      await work()
    } catch (e) {
      toast.error(String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Settings</DialogTitle>
          <DialogDescription>
            Saved requests are YAML files in the workspace folder, so a folder
            inside a git repository lets you commit them.
          </DialogDescription>
        </DialogHeader>

        <section className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold">Workspace folder</h3>
          <code className="rounded-xl bg-muted px-3 py-2 font-mono text-xs break-all">
            {workspace?.path ?? '…'}
          </code>
          <p className="text-xs text-muted-foreground">
            {workspace?.isDefault
              ? 'The default folder, in the app data folder.'
              : 'A folder you chose.'}{' '}
            {items.length} saved request{items.length === 1 ? '' : 's'} found
            {error ? `; ${error}` : '.'} Opi reads and writes only the{' '}
            <code>saved</code> folder inside it.
          </p>
          <div className="flex gap-2">
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => void run(() => savedStore.chooseWorkspace())}
            >
              <FolderOpen /> Choose folder…
            </Button>
            {workspace && !workspace.isDefault && (
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() => void run(() => savedStore.resetWorkspace())}
              >
                Use the default
              </Button>
            )}
          </div>
        </section>

        <UpdatesSection
          autoCheck={autoCheck}
          onAutoCheckChange={setAutoCheck}
          version={version}
          commit={BUILD_INFO.commit}
          buildDate={BUILD_INFO.date}
        />
      </DialogContent>
    </Dialog>
  )
}
