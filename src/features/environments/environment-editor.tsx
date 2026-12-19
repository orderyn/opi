import { useState } from 'react'
import { Loader2, Plus, Trash2 } from 'lucide-react'
import { Button } from '#/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '#/components/ui/dialog'
import { Input } from '#/components/ui/input'
import { PROFILE_KINDS, newProfile } from '#/features/auth/profile'
import type {
  AuthProfile,
  HttpCall,
  ProfileKind,
} from '#/features/auth/profile'
import { DEFAULT_SPEC_PATH, makeId, validateEnvironment } from './model'
import { orderlynLocal } from './presets'
import type { Environment, ServiceConfig } from './model'

const area =
  'min-h-16 w-full rounded-2xl border border-transparent bg-input/50 px-3 py-2 font-mono text-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30'
const select =
  'h-9 w-full rounded-3xl border border-transparent bg-input/50 px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30'

function Field({
  label,
  hint,
  children,
}: {
  label: string
  hint?: string
  children: React.ReactNode
}) {
  return (
    <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
      {label}
      {children}
      {hint && <span className="font-normal">{hint}</span>}
    </label>
  )
}

function CallFields({
  title,
  call,
  onChange,
}: {
  title: string
  call: HttpCall
  onChange: (call: HttpCall) => void
}) {
  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs font-semibold">{title}</p>
      <Field label="POST path">
        <Input
          value={call.path}
          onChange={(e) => onChange({ ...call, path: e.target.value })}
          className="font-mono text-xs"
          spellCheck={false}
        />
      </Field>
      <Field label="JSON body">
        <textarea
          value={call.body}
          onChange={(e) => onChange({ ...call, body: e.target.value })}
          className={area}
          spellCheck={false}
        />
      </Field>
    </div>
  )
}

function ProfileFields({
  profile,
  services,
  others,
  onChange,
}: {
  profile: AuthProfile
  services: ServiceConfig[]
  others: AuthProfile[]
  onChange: (profile: AuthProfile) => void
}) {
  const header = (
    <div className="grid grid-cols-2 gap-2">
      <Field label="Header name">
        <Input
          value={
            profile.kind === 'basic' ? 'Authorization' : profile.headerName
          }
          onChange={(e) =>
            profile.kind !== 'basic' &&
            onChange({ ...profile, headerName: e.target.value })
          }
          disabled={profile.kind === 'basic'}
          className="font-mono text-xs"
          spellCheck={false}
        />
      </Field>
      <Field label="Scheme" hint="Empty sends the bare value.">
        <Input
          value={profile.kind === 'basic' ? 'Basic' : profile.scheme}
          onChange={(e) =>
            profile.kind !== 'basic' &&
            onChange({ ...profile, scheme: e.target.value })
          }
          disabled={profile.kind === 'basic'}
          className="font-mono text-xs"
          spellCheck={false}
        />
      </Field>
    </div>
  )

  const service = (serviceId: string, set: (serviceId: string) => void) => (
    <Field label="Service">
      <select
        value={serviceId}
        onChange={(e) => set(e.target.value)}
        className={select}
      >
        {!services.some((s) => s.id === serviceId) && (
          <option value={serviceId}>{serviceId || '(none)'}</option>
        )}
        {services.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>
    </Field>
  )

  if (profile.kind === 'static') return header
  if (profile.kind === 'basic') {
    return (
      <Field
        label="User name"
        hint="The password is asked for when you sign in."
      >
        <Input
          value={profile.username}
          onChange={(e) => onChange({ ...profile, username: e.target.value })}
          spellCheck={false}
        />
      </Field>
    )
  }

  const tokenFields = (
    tokens: { access: string; refresh?: string; expiresIn?: string },
    set: (tokens: {
      access: string
      refresh?: string
      expiresIn?: string
    }) => void,
    withRefresh: boolean,
  ) => (
    <div className="flex flex-col gap-2">
      <p className="text-xs font-semibold">Where the answer keeps the values</p>
      <p className="text-xs text-muted-foreground">
        Paths into the JSON answer, such as <code>access_token</code> or{' '}
        <code>data.token</code>; <code>a|b</code> tries each in turn.
      </p>
      <div className="grid grid-cols-3 gap-2">
        <Field label="Access token">
          <Input
            value={tokens.access}
            onChange={(e) => set({ ...tokens, access: e.target.value })}
            className="font-mono text-xs"
            spellCheck={false}
          />
        </Field>
        {withRefresh && (
          <Field label="Refresh token">
            <Input
              value={tokens.refresh ?? ''}
              onChange={(e) =>
                set({ ...tokens, refresh: e.target.value || undefined })
              }
              className="font-mono text-xs"
              spellCheck={false}
            />
          </Field>
        )}
        <Field label="Expires in (s)">
          <Input
            value={tokens.expiresIn ?? ''}
            onChange={(e) =>
              set({ ...tokens, expiresIn: e.target.value || undefined })
            }
            className="font-mono text-xs"
            spellCheck={false}
          />
        </Field>
      </div>
    </div>
  )

  if (profile.kind === 'login') {
    return (
      <div className="flex flex-col gap-3">
        {service(profile.serviceId, (serviceId) =>
          onChange({ ...profile, serviceId }),
        )}
        <CallFields
          title="Login request"
          call={profile.login}
          onChange={(login) => onChange({ ...profile, login })}
        />
        {tokenFields(
          profile.tokens,
          (tokens) => onChange({ ...profile, tokens }),
          true,
        )}
        {header}
        {(
          [
            ['refresh', 'Refresh request', '/refresh'],
            ['logout', 'Logout request', '/logout'],
          ] as const
        ).map(([key, label, path]) => (
          <div key={key} className="flex flex-col gap-2">
            <label className="flex items-center gap-2 text-xs font-medium">
              <input
                type="checkbox"
                checked={profile[key] !== undefined}
                onChange={(e) =>
                  onChange({
                    ...profile,
                    [key]: e.target.checked
                      ? { path, body: '{ "refreshToken": "{{refreshToken}}" }' }
                      : undefined,
                  })
                }
              />
              {label}
              <span className="font-normal text-muted-foreground">
                {key === 'refresh'
                  ? '(keeps you signed in; the refresh token goes to the keychain)'
                  : '(tells the service when you log out)'}
              </span>
            </label>
            {profile[key] && (
              <CallFields
                title={`${label}, with {{refreshToken}} filled in`}
                call={profile[key]}
                onChange={(call) => onChange({ ...profile, [key]: call })}
              />
            )}
          </div>
        ))}
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-3">
      <Field label="Token comes from">
        <select
          value={profile.from}
          onChange={(e) => onChange({ ...profile, from: e.target.value })}
          className={select}
        >
          {!others.some((p) => p.id === profile.from) && (
            <option value={profile.from}>{profile.from || '(none)'}</option>
          )}
          {others.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </Field>
      {service(profile.serviceId, (serviceId) =>
        onChange({ ...profile, serviceId }),
      )}
      <CallFields
        title="Exchange request (sent with the token of the profile above)"
        call={profile.call}
        onChange={(call) => onChange({ ...profile, call })}
      />
      {tokenFields(
        profile.tokens,
        (tokens) => onChange({ ...profile, tokens }),
        false,
      )}
      {header}
    </div>
  )
}

/** Services and auth profiles of one environment. Saving validates; the problems are listed instead. */
export function EnvironmentEditor({
  open,
  initial,
  onSave,
  onDelete,
  onCancel,
}: {
  open: boolean
  initial: Environment
  onSave: (environment: Environment) => Promise<void>
  /** Only for an environment that already exists. */
  onDelete?: () => Promise<void>
  onCancel: () => void
}) {
  const [draft, setDraft] = useState<Environment>(() =>
    structuredClone(initial),
  )
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const problems = validateEnvironment(draft)

  const setService = (index: number, change: Partial<ServiceConfig>) =>
    setDraft((d) => ({
      ...d,
      services: d.services.map((s, i) =>
        i === index ? { ...s, ...change } : s,
      ),
    }))

  function addService() {
    setDraft((d) => ({
      ...d,
      services: [
        ...d.services,
        {
          id: makeId(
            'service',
            d.services.map((s) => s.id),
          ),
          name: '',
          baseUrl: 'https://',
          specPath: DEFAULT_SPEC_PATH,
        },
      ],
    }))
  }

  function addProfile() {
    setDraft((d) => ({
      ...d,
      auth: [
        ...d.auth,
        newProfile(
          'static',
          makeId(
            'profile',
            d.auth.map((p) => p.id),
          ),
          '',
          { serviceId: d.services[0]?.id ?? '', from: d.auth[0]?.id ?? '' },
        ),
      ],
    }))
  }

  function setProfile(index: number, profile: AuthProfile) {
    setDraft((d) => ({
      ...d,
      auth: d.auth.map((p, i) => (i === index ? profile : p)),
    }))
  }

  function changeKind(index: number, kind: ProfileKind) {
    const current = draft.auth[index]
    setProfile(
      index,
      newProfile(kind, current.id, current.name, {
        serviceId: draft.services[0]?.id ?? '',
        from: draft.auth.find((p) => p.id !== current.id)?.id ?? '',
      }),
    )
  }

  async function run(work: () => Promise<void>) {
    setSaving(true)
    setError(null)
    try {
      await work()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onCancel()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {onDelete ? `Environment · ${initial.name}` : 'New environment'}
          </DialogTitle>
          <DialogDescription>
            An environment is a set of services (each serves an OpenAPI spec)
            and the ways to sign in to them. Secrets are not part of it: they go
            to the system keychain.
          </DialogDescription>
        </DialogHeader>

        {!onDelete && (
          <div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setDraft(orderlynLocal())}
            >
              Fill in the Orderlyn local preset
            </Button>
          </div>
        )}

        <div className="grid grid-cols-[1fr_9rem] gap-3">
          <Field label="Name">
            <Input
              value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              autoFocus
            />
          </Field>
          <Field label="Poll every (s)">
            <Input
              type="number"
              min={1}
              value={draft.pollIntervalSeconds}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  pollIntervalSeconds: Number(e.target.value),
                })
              }
            />
          </Field>
        </div>

        <section className="flex flex-col gap-3">
          <h3 className="text-sm font-semibold">Services</h3>
          {draft.services.length === 0 && (
            <p className="text-xs text-muted-foreground">
              Add the services whose specs Opi should read.
            </p>
          )}
          {draft.services.map((service, i) => (
            <div
              key={service.id}
              className="grid grid-cols-[1fr_2fr_1fr_auto] items-end gap-2 rounded-2xl border p-3"
            >
              <Field label="Name">
                <Input
                  value={service.name}
                  onChange={(e) => setService(i, { name: e.target.value })}
                />
              </Field>
              <Field label="Base URL">
                <Input
                  value={service.baseUrl}
                  onChange={(e) => setService(i, { baseUrl: e.target.value })}
                  className="font-mono text-xs"
                  spellCheck={false}
                />
              </Field>
              <Field label="Spec path">
                <Input
                  value={service.specPath}
                  onChange={(e) => setService(i, { specPath: e.target.value })}
                  className="font-mono text-xs"
                  spellCheck={false}
                />
              </Field>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Remove service ${service.name || service.id}`}
                onClick={() =>
                  setDraft((d) => ({
                    ...d,
                    services: d.services.filter((_, n) => n !== i),
                  }))
                }
              >
                <Trash2 />
              </Button>
            </div>
          ))}
          <div>
            <Button variant="outline" size="sm" onClick={addService}>
              <Plus /> Add service
            </Button>
          </div>
        </section>

        <section className="flex flex-col gap-3">
          <h3 className="text-sm font-semibold">Auth profiles</h3>
          {draft.auth.length === 0 && (
            <p className="text-xs text-muted-foreground">
              Without a profile, requests go out with no credentials.
            </p>
          )}
          {draft.auth.map((profile, i) => (
            <div
              key={profile.id}
              className="flex flex-col gap-3 rounded-2xl border p-3"
            >
              <div className="grid grid-cols-[1fr_1fr_auto] items-end gap-2">
                <Field label="Name">
                  <Input
                    value={profile.name}
                    onChange={(e) =>
                      setProfile(i, { ...profile, name: e.target.value })
                    }
                  />
                </Field>
                <Field
                  label="Kind"
                  hint={
                    PROFILE_KINDS.find((k) => k.kind === profile.kind)?.hint
                  }
                >
                  <select
                    value={profile.kind}
                    onChange={(e) =>
                      changeKind(i, e.target.value as ProfileKind)
                    }
                    className={select}
                  >
                    {PROFILE_KINDS.map((k) => (
                      <option key={k.kind} value={k.kind}>
                        {k.label}
                      </option>
                    ))}
                  </select>
                </Field>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Remove profile ${profile.name || profile.id}`}
                  onClick={() =>
                    setDraft((d) => ({
                      ...d,
                      auth: d.auth.filter((_, n) => n !== i),
                    }))
                  }
                >
                  <Trash2 />
                </Button>
              </div>
              <ProfileFields
                profile={profile}
                services={draft.services}
                others={draft.auth.filter((p) => p.id !== profile.id)}
                onChange={(next) => setProfile(i, next)}
              />
            </div>
          ))}
          <div>
            <Button variant="outline" size="sm" onClick={addProfile}>
              <Plus /> Add auth profile
            </Button>
          </div>
        </section>

        {problems.length > 0 && (
          <ul
            role="status"
            className="list-disc rounded-xl bg-warning-soft py-2 pr-3 pl-7 text-xs text-warning"
          >
            {problems.map((p, i) => (
              <li key={`${i}-${p}`}>{p}</li>
            ))}
          </ul>
        )}
        {error && (
          <p role="alert" className="text-sm break-words text-destructive">
            {error}
          </p>
        )}

        <DialogFooter className="items-center sm:justify-between">
          {onDelete ? (
            confirmDelete ? (
              <span className="flex items-center gap-2 text-xs">
                Delete this environment and its keychain entries?
                <Button
                  variant="destructive"
                  size="sm"
                  disabled={saving}
                  onClick={() => void run(onDelete)}
                >
                  Delete
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setConfirmDelete(false)}
                >
                  Keep
                </Button>
              </span>
            ) : (
              <Button
                variant="ghost"
                size="sm"
                className="text-destructive"
                onClick={() => setConfirmDelete(true)}
              >
                <Trash2 /> Delete environment
              </Button>
            )
          ) : (
            <span />
          )}
          <span className="flex gap-2">
            <Button variant="outline" onClick={onCancel}>
              Cancel
            </Button>
            <Button
              disabled={saving || problems.length > 0}
              onClick={() => void run(() => onSave(draft))}
            >
              {saving && <Loader2 className="animate-spin" />} Save
            </Button>
          </span>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
