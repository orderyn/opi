import { useState } from 'react'
import { Download, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { CodeEditor } from '#/components/code-editor'
import { Button } from '#/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '#/components/ui/tabs'
import { saveBody } from '#/lib/tauri'
import type { HttpResponse } from '#/lib/tauri'
import { cn } from '#/lib/utils'
import {
  decodeBody,
  formatBytes,
  readProblem,
  statusText,
  statusTone,
  suggestedFileName,
} from './response'
import type { Problem, StatusTone } from './response'
import type { ResponseState } from './store'

const TONE: Record<StatusTone, string> = {
  success: 'bg-success-soft text-success',
  info: 'bg-info-soft text-info',
  warning: 'bg-warning-soft text-warning',
  danger: 'bg-destructive/10 text-destructive',
}

function ErrorBanner({ problem }: { problem: Problem }) {
  const headline = problem.code ?? problem.title ?? `HTTP ${problem.status}`
  const text = problem.detail ?? (problem.code ? problem.title : undefined)
  return (
    <div className="flex flex-col gap-1 rounded-2xl border border-destructive/30 bg-destructive/5 px-4 py-3">
      <div className="font-mono text-sm font-semibold text-destructive">
        {headline}
      </div>
      {text && <div className="text-sm">{text}</div>}
      {problem.type && (
        <div className="font-mono text-[11px] break-all text-muted-foreground">
          {problem.type}
        </div>
      )}
      {problem.errors && (
        <ul className="mt-1 text-xs">
          {problem.errors.map(([field, message], i) => (
            <li key={`${field}-${i}`}>
              <span className="font-mono">{field}</span>: {message}
            </li>
          ))}
        </ul>
      )}
      {problem.requestId && (
        <div className="text-[11px] text-muted-foreground">
          request id {problem.requestId}
        </div>
      )}
    </div>
  )
}

function BinaryBody({
  response,
  url,
}: {
  response: HttpResponse
  url: string
}) {
  const [saving, setSaving] = useState(false)

  async function save() {
    setSaving(true)
    try {
      const path = await saveBody(
        suggestedFileName(response, url),
        response.body,
      )
      if (path) toast.success(`Saved to ${path}`)
    } catch (error) {
      toast.error(`Could not save the file: ${String(error)}`)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="flex flex-col items-start gap-3 p-4">
      <p className="text-sm text-muted-foreground">
        Binary response, {formatBytes(response.sizeBytes)}.
      </p>
      <Button variant="outline" onClick={() => void save()} disabled={saving}>
        {saving ? <Loader2 className="animate-spin" /> : <Download />}
        Save to file
      </Button>
    </div>
  )
}

function Done({ state }: { state: Extract<ResponseState, { phase: 'done' }> }) {
  const { response, request } = state
  const body = decodeBody(response)
  const problem = readProblem(body)

  return (
    <Tabs defaultValue="body" className="h-full min-h-0 gap-0">
      <div className="flex flex-wrap items-center gap-3 px-4 pt-3">
        <span
          className={cn(
            'rounded-full px-3 py-1 text-sm font-semibold tabular-nums',
            TONE[statusTone(response.status)],
          )}
        >
          {response.status} {statusText(response.status)}
        </span>
        <span className="text-xs text-muted-foreground tabular-nums">
          {response.durationMs} ms
        </span>
        <span className="text-xs text-muted-foreground tabular-nums">
          {formatBytes(response.sizeBytes)}
        </span>
        <span
          className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted-foreground"
          title={request.url}
        >
          {request.method} {request.url}
        </span>
      </div>
      <TabsList variant="line" className="mx-4">
        <TabsTrigger value="body">Body</TabsTrigger>
        <TabsTrigger value="headers">
          Headers{' '}
          <span className="text-xs text-muted-foreground">
            {response.headers.length}
          </span>
        </TabsTrigger>
      </TabsList>

      <TabsContent
        value="body"
        className="flex min-h-0 flex-col gap-2 px-4 pb-3"
      >
        {problem && <ErrorBanner problem={problem} />}
        {body.kind === 'binary' ? (
          <BinaryBody response={response} url={request.url} />
        ) : body.text === '' ? (
          <p className="p-2 text-sm text-muted-foreground">
            Empty response body.
          </p>
        ) : (
          <CodeEditor
            value={body.text}
            json={body.kind === 'json'}
            readOnly
            ariaLabel="Response body"
            className="min-h-0 flex-1 rounded-2xl border bg-card"
          />
        )}
      </TabsContent>

      <TabsContent
        value="headers"
        className="min-h-0 overflow-y-auto px-4 pb-3"
      >
        <table className="w-full text-left text-xs">
          <tbody>
            {response.headers.map(([name, value], i) => (
              <tr key={`${name}-${i}`} className="border-b last:border-0">
                <td className="w-56 py-1.5 pr-4 align-top font-mono font-medium">
                  {name}
                </td>
                <td className="py-1.5 font-mono break-all text-muted-foreground">
                  {value}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </TabsContent>
    </Tabs>
  )
}

const TLS_HINT =
  'Opi always checks certificates. If this is a local development CA, import its root certificate into the Windows Trusted Root store (see the README).'

/** The response of the last send: waiting, failed before an answer, or the answer itself. */
export function ResponseView({ state }: { state: ResponseState }) {
  switch (state.phase) {
    case 'idle':
      return (
        <div className="flex h-full items-center justify-center p-6 text-sm text-muted-foreground">
          Press Send (Ctrl+Enter) to see the response.
        </div>
      )
    case 'sending':
      return (
        <div className="flex h-full items-center justify-center gap-2 p-6 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" /> Sending…
        </div>
      )
    case 'failed':
      return (
        <div role="alert" className="flex flex-col gap-2 p-4">
          <p className="text-sm font-semibold text-destructive">No response</p>
          <p className="text-sm break-words">{state.message}</p>
          <p className="font-mono text-[11px] text-muted-foreground">
            {state.request.method} {state.request.url}
          </p>
          {state.kind === 'tls' && (
            <p className="text-xs text-muted-foreground">{TLS_HINT}</p>
          )}
        </div>
      )
    case 'done':
      return <Done state={state} />
  }
}
