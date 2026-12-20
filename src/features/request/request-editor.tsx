import { Bookmark, Loader2, Play, Plus, X } from 'lucide-react'
import { CodeEditor } from '#/components/code-editor'
import { Button } from '#/components/ui/button'
import { Input } from '#/components/ui/input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '#/components/ui/tabs'
import type { ServiceConfig } from '#/features/environments/model'
import { expiryText } from '#/features/auth/format'
import { headerSpec } from '#/features/auth/profile'
import type { AuthProfile } from '#/features/auth/profile'
import { profileStatus } from '#/features/auth/status'
import { useAuth } from '#/features/auth/use-auth'
import { useNow } from '#/features/auth/use-now'
import { MethodBadge } from '#/features/specs/method-badge'
import { readRequestBody } from '#/lib/openapi/example'
import type { ParsedOperation } from '#/lib/openapi/types'
import { cn } from '#/lib/utils'
import {
  NO_AUTH,
  bodyMode,
  buildUrl,
  missingRequired,
  readParams,
} from './draft'
import { FormEditor } from './form-editor'
import type { ExtraRow, ParamLocation, ParamSpec, RequestDraft } from './draft'

interface RequestEditorProps {
  service: ServiceConfig
  /** The auth profiles of the environment, to pick from. */
  profiles: AuthProfile[]
  operation: ParsedOperation
  draft: RequestDraft
  sending: boolean
  onDraftChange: (update: (draft: RequestDraft) => RequestDraft) => void
  onResetBody: () => void
  onSend: () => void
  onOpenAuth: () => void
  /** Name of the saved request this draft belongs to, if any. */
  savedName?: string
  onSave: () => void
  onSaveAs: () => void
}

const SECTION_TITLE: Record<ParamLocation, string> = {
  path: 'Path',
  query: 'Query',
  header: 'Headers',
}

/** Says what the chosen profile puts on the request, and opens the auth dialog when it has no credential. */
function AuthStatus({
  profile,
  onOpenAuth,
}: {
  profile: AuthProfile | undefined
  onOpenAuth: () => void
}) {
  const auth = useAuth()
  const now = useNow()
  if (!profile) {
    return (
      <p className="text-sm text-muted-foreground">
        No credential header is added.
      </p>
    )
  }
  const status = profileStatus(auth, profile)
  const spec = headerSpec(profile)
  const sent = `${spec.headerName}: ${spec.scheme ? `${spec.scheme} …` : '…'}`
  const hasToken = profile.kind === 'login' || profile.kind === 'exchange'
  return (
    <div className="flex flex-col items-start gap-2">
      <p className="text-sm text-muted-foreground">
        {status.state === 'ready'
          ? status.session
            ? `${profile.name} is sent as ${sent} (expires in ${expiryText(status.session.expiresAt, now)}). It is renewed automatically before it runs out, and once more after a 401.`
            : `${profile.name} is sent as ${sent}.`
          : status.state === 'saved'
            ? `The saved ${profile.name} login is loaded when the request is sent.`
            : `${profile.name} has no credential yet, so no header is added.`}
      </p>
      {status.state === 'none' && (
        <Button variant="outline" size="sm" onClick={onOpenAuth}>
          {hasToken ? 'Sign in' : 'Set the value'}
        </Button>
      )}
    </div>
  )
}

/** The URL as it will be sent; a path parameter that is still empty stays visible as {name}. */
function UrlLine({ url }: { url: string }) {
  return (
    <code
      className="min-w-0 flex-1 truncate rounded-xl bg-muted px-3 py-1.5 font-mono text-xs"
      title={url}
    >
      {url.split(/(\{[^}]+\})/).map((part, i) =>
        part.startsWith('{') ? (
          <span key={i} className="font-semibold text-warning">
            {part}
          </span>
        ) : (
          part
        ),
      )}
    </code>
  )
}

function ParamRow({
  param,
  value,
  invalid,
  onChange,
}: {
  param: ParamSpec
  value: string
  invalid: boolean
  onChange: (value: string) => void
}) {
  return (
    <div
      className="grid grid-cols-[minmax(8rem,14rem)_1fr] items-center gap-3"
      title={param.description || undefined}
    >
      <label className="min-w-0">
        <span className="block truncate font-mono text-xs">
          {param.name}
          {param.required && (
            <span className="ml-0.5 text-destructive" aria-label="required">
              *
            </span>
          )}
        </span>
        <span className="block truncate text-[11px] text-muted-foreground">
          {param.type}
        </span>
        {/* the input is labelled by the parameter name through aria-label below */}
      </label>
      <Input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-label={`${param.location} parameter ${param.name}`}
        aria-invalid={invalid}
        placeholder={invalid ? 'required' : ''}
        className="font-mono text-xs"
      />
    </div>
  )
}

function ExtraRows({
  rows,
  addLabel,
  namePlaceholder,
  onChange,
}: {
  rows: ExtraRow[]
  addLabel: string
  namePlaceholder: string
  onChange: (rows: ExtraRow[]) => void
}) {
  const patch = (id: string, change: Partial<ExtraRow>) =>
    onChange(rows.map((r) => (r.id === id ? { ...r, ...change } : r)))

  return (
    <div className="flex flex-col gap-2">
      {rows.map((row) => (
        <div
          key={row.id}
          className="grid grid-cols-[minmax(8rem,14rem)_1fr_auto] items-center gap-3"
        >
          <Input
            value={row.name}
            onChange={(e) => patch(row.id, { name: e.target.value })}
            placeholder={namePlaceholder}
            aria-label={`${namePlaceholder} name`}
            className="font-mono text-xs"
          />
          <Input
            value={row.value}
            onChange={(e) => patch(row.id, { value: e.target.value })}
            placeholder="value"
            aria-label={`${namePlaceholder} value`}
            className="font-mono text-xs"
          />
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Remove"
            onClick={() => onChange(rows.filter((r) => r.id !== row.id))}
          >
            <X />
          </Button>
        </div>
      ))}
      <div>
        <Button
          variant="outline"
          size="sm"
          onClick={() =>
            onChange([
              ...rows,
              { id: crypto.randomUUID(), name: '', value: '' },
            ])
          }
        >
          <Plus /> {addLabel}
        </Button>
      </div>
    </div>
  )
}

export function RequestEditor({
  service,
  profiles,
  operation,
  draft,
  sending,
  onDraftChange,
  onResetBody,
  onSend,
  onOpenAuth,
  savedName,
  onSave,
  onSaveAs,
}: RequestEditorProps) {
  const params = readParams(operation)
  const missing = new Set(missingRequired(operation, draft))
  const bodyInfo = readRequestBody(operation.requestBody)
  const mode = bodyMode(operation)
  const canHaveBody = operation.method !== 'GET' && operation.method !== 'HEAD'
  const url = buildUrl(service.baseUrl, operation, draft)

  const setParam = (location: ParamLocation, name: string, value: string) =>
    onDraftChange((d) => ({
      ...d,
      [location]: { ...d[location], [name]: value },
    }))

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 p-4">
      <header className="flex flex-col gap-1">
        <div className="flex items-center gap-2">
          <MethodBadge method={operation.method} />
          <UrlLine url={url} />
          <Button
            variant="outline"
            onClick={onSave}
            title={
              savedName
                ? `Save over “${savedName}” (Ctrl+S)`
                : 'Save this request (Ctrl+S)'
            }
          >
            <Bookmark /> Save
          </Button>
          {savedName && (
            <Button
              variant="ghost"
              onClick={onSaveAs}
              title="Save as a new request"
            >
              Save as…
            </Button>
          )}
          <Button onClick={onSend} disabled={sending} title="Send (Ctrl+Enter)">
            {sending ? <Loader2 className="animate-spin" /> : <Play />}
            Send
          </Button>
        </div>
        <p className="truncate text-xs text-muted-foreground">
          {[
            service.name,
            operation.tags.join(', '),
            operation.summary ?? operation.operationId,
          ]
            .filter(Boolean)
            .join(' · ')}
          {operation.deprecated && ' · deprecated'}
          {savedName && ` · saved as “${savedName}”`}
        </p>
      </header>

      <Tabs
        defaultValue={canHaveBody && draft.body ? 'body' : 'params'}
        className="min-h-0 flex-1"
      >
        <TabsList variant="line">
          <TabsTrigger value="params">
            Params
            {params.length +
              draft.extraQuery.length +
              draft.extraHeaders.length >
              0 && (
              <span className="text-xs text-muted-foreground">
                {params.length +
                  draft.extraQuery.length +
                  draft.extraHeaders.length}
              </span>
            )}
          </TabsTrigger>
          <TabsTrigger value="body">Body</TabsTrigger>
          <TabsTrigger value="auth">Auth</TabsTrigger>
        </TabsList>

        <TabsContent value="params" className="min-h-0 overflow-y-auto pr-1">
          <div className="flex flex-col gap-5 pb-2">
            {(['path', 'query', 'header'] as const).map((location) => {
              const rows = params.filter((p) => p.location === location)
              if (rows.length === 0) return null
              return (
                <section key={location} className="flex flex-col gap-2">
                  <h3 className="text-xs font-semibold text-muted-foreground uppercase">
                    {SECTION_TITLE[location]}
                  </h3>
                  {rows.map((param) => (
                    <ParamRow
                      key={param.name}
                      param={param}
                      value={draft[location][param.name] ?? ''}
                      invalid={missing.has(`${location}:${param.name}`)}
                      onChange={(value) =>
                        setParam(location, param.name, value)
                      }
                    />
                  ))}
                </section>
              )
            })}
            {params.length === 0 && (
              <p className="text-sm text-muted-foreground">
                No parameters in the spec.
              </p>
            )}

            <section className="flex flex-col gap-2">
              <h3 className="text-xs font-semibold text-muted-foreground uppercase">
                Extra query parameters
              </h3>
              <ExtraRows
                rows={draft.extraQuery}
                addLabel="Add query parameter"
                namePlaceholder="query"
                onChange={(extraQuery) =>
                  onDraftChange((d) => ({ ...d, extraQuery }))
                }
              />
            </section>
            <section className="flex flex-col gap-2">
              <h3 className="text-xs font-semibold text-muted-foreground uppercase">
                Extra headers
              </h3>
              <ExtraRows
                rows={draft.extraHeaders}
                addLabel="Add header"
                namePlaceholder="header"
                onChange={(extraHeaders) =>
                  onDraftChange((d) => ({ ...d, extraHeaders }))
                }
              />
            </section>
          </div>
        </TabsContent>

        <TabsContent value="body" className="flex min-h-0 flex-col gap-2">
          {!canHaveBody ? (
            <p className="text-sm text-muted-foreground">
              {operation.method} requests are sent without a body.
            </p>
          ) : (
            <>
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-muted-foreground">
                  {bodyInfo
                    ? bodyInfo.contentType
                    : 'No request body in the spec: anything typed here is sent as application/json.'}
                  {bodyInfo &&
                    !bodyInfo.isJson &&
                    mode === 'text' &&
                    ' (sent as raw text)'}
                </span>
                {bodyInfo?.isJson && (
                  <Button variant="outline" size="sm" onClick={onResetBody}>
                    Reset to example
                  </Button>
                )}
              </div>
              {mode === 'text' ? (
                <CodeEditor
                  value={draft.body}
                  onChange={(body) => onDraftChange((d) => ({ ...d, body }))}
                  json={bodyInfo?.isJson ?? true}
                  onSubmit={onSend}
                  ariaLabel="Request body"
                  className="min-h-24 flex-1 rounded-2xl border bg-card"
                />
              ) : (
                <div className="min-h-0 flex-1 overflow-y-auto">
                  <FormEditor
                    rows={draft.form}
                    mode={mode}
                    onChange={(form) => onDraftChange((d) => ({ ...d, form }))}
                  />
                </div>
              )}
            </>
          )}
        </TabsContent>

        <TabsContent value="auth" className="flex flex-col gap-3">
          <div
            role="radiogroup"
            aria-label="Credential to send"
            className="flex flex-wrap gap-2"
          >
            {[
              ...profiles.map((p) => ({ value: p.id, label: p.name })),
              { value: NO_AUTH, label: 'None' },
            ].map((option) => (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={draft.auth === option.value}
                onClick={() =>
                  onDraftChange((d) => ({ ...d, auth: option.value }))
                }
                className={cn(
                  'rounded-full border px-4 py-1.5 text-sm transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/30',
                  draft.auth === option.value
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'hover:bg-muted',
                )}
              >
                {option.label}
              </button>
            ))}
          </div>
          {draft.auth !== NO_AUTH &&
          !profiles.some((p) => p.id === draft.auth) ? (
            <p className="text-sm text-warning">
              This request used the profile “{draft.auth}”, which this
              environment does not have. No header is added.
            </p>
          ) : (
            <AuthStatus
              profile={profiles.find((p) => p.id === draft.auth)}
              onOpenAuth={onOpenAuth}
            />
          )}
        </TabsContent>
      </Tabs>
    </div>
  )
}
