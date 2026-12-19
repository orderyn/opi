import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { SplitPane } from '#/components/split-pane'
import { authorize } from '#/features/auth/use-auth'
import type { Environment } from '#/features/environments/model'
import { historyStore } from '#/features/history/use-history'
import { NameDialog } from '#/features/saved/dialogs'
import { savedFromDraft } from '#/features/saved/model'
import { redactDraft } from '#/features/saved/redact'
import { savedStore, useSaved } from '#/features/saved/use-saved'
import type { ParsedOperation } from '#/lib/openapi/types'
import { RequestEditor } from './request-editor'
import { ResponseView } from './response-view'
import { requestKey } from './store'
import { requestStore, useRequestEntry } from './use-request-store'

/** The request editor on top and the response below, for one operation. */
export function RequestPanel({
  environment,
  serviceId,
  operation,
  onOpenAuth,
}: {
  environment: Environment
  serviceId: string
  operation: ParsedOperation
  onOpenAuth: () => void
}) {
  const key = requestKey(environment.id, serviceId, operation.key)
  const entry = useRequestEntry(key)
  const [naming, setNaming] = useState(false)
  const service = environment.services.find((s) => s.id === serviceId)
  const { items } = useSaved()
  const linked = items.find((i) => i.path === entry?.savedPath)
  const linkedSaved = linked?.saved ?? undefined

  useEffect(() => {
    requestStore.ensure(key, operation, environment.auth[0]?.id)
  }, [key, operation, environment.auth])

  async function send() {
    if (!service || !entry) return
    await requestStore.sendRequest(key, {
      baseUrl: service.baseUrl,
      operation,
      authorize,
    })
    const done = requestStore.getSnapshot()[key]
    const response = done?.response
    if (done && (response?.phase === 'done' || response?.phase === 'failed')) {
      historyStore.add({
        environment: environment.id,
        serviceId,
        operationKey: operation.key,
        method: response.request.method,
        url: response.request.url,
        status: response.phase === 'done' ? response.response.status : null,
        durationMs:
          response.phase === 'done' ? response.response.durationMs : null,
        error: response.phase === 'failed' ? response.message : undefined,
        draft: done.draft,
      })
    }
  }

  /** Saves the typed request, without any password or token in it. */
  async function save(name: string, path?: string) {
    if (!entry) return
    const { draft, changed } = redactDraft(entry.draft)
    try {
      const saved = await savedStore.save(
        savedFromDraft(name, serviceId, operation, draft),
        path,
      )
      requestStore.setSavedPath(key, saved)
      toast.success(`Saved “${name}”`)
      if (changed) {
        toast.warning('Passwords and tokens were left out of the saved file.')
      }
    } catch (error) {
      toast.error(`Could not save: ${String(error)}`)
    }
  }

  const saveClicked = () => {
    if (linkedSaved && entry?.savedPath)
      void save(linkedSaved.name, entry.savedPath)
    else setNaming(true)
  }

  // Ctrl+Enter sends and Ctrl+S saves, from anywhere in the panel. The code editor handles its own
  // Ctrl+Enter and calls preventDefault, so a key it already used is not sent twice.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !(event.ctrlKey || event.metaKey)) return
      if (event.key === 'Enter') {
        event.preventDefault()
        void send()
      } else if (event.key === 's') {
        event.preventDefault()
        saveClicked()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  })

  if (!service || !entry) return null

  const defaultName =
    operation.summary ?? operation.operationId ?? operation.key

  return (
    <>
      <SplitPane
        initialRatio={0.55}
        top={
          <RequestEditor
            service={service}
            profiles={environment.auth}
            operation={operation}
            draft={entry.draft}
            sending={entry.response.phase === 'sending'}
            onDraftChange={(update) => requestStore.updateDraft(key, update)}
            onResetBody={() => requestStore.resetBody(key, operation)}
            onSend={() => void send()}
            onOpenAuth={onOpenAuth}
            savedName={linkedSaved?.name}
            onSave={saveClicked}
            onSaveAs={() => setNaming(true)}
          />
        }
        bottom={<ResponseView state={entry.response} />}
      />
      {naming && (
        <NameDialog
          open
          title="Save request"
          initial={defaultName}
          confirmLabel="Save"
          onCancel={() => setNaming(false)}
          onConfirm={(name) => {
            setNaming(false)
            void save(name)
          }}
        />
      )}
    </>
  )
}
