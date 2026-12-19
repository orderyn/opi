import { useState } from 'react'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '#/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '#/components/ui/dialog'
import { Input } from '#/components/ui/input'
import type { Environment } from '#/features/environments/model'
import type { ParsedOperation } from '#/lib/openapi/types'
import { missingAuthPaths } from './paths'
import { inputFields, isSecretField } from './profile'
import type { AuthProfile, ExchangeProfile, LoginProfile } from './profile'
import { KIND_LABEL, profileStatus } from './status'
import { TokenCard } from './token-card'
import { authStore, useAuth } from './use-auth'

function Field({
  label,
  children,
}: {
  label: string
  children: React.ReactNode
}) {
  return (
    <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
      {label}
      {children}
    </label>
  )
}

function Problem({ text }: { text: string }) {
  return (
    <p role="alert" className="text-sm break-words text-destructive">
      {text}
    </p>
  )
}

/** The fields of a login or exchange request. What looks secret is hidden and cleared after sending. */
function CallForm({
  profile,
  call,
  submitLabel,
  variant,
  run,
}: {
  profile: LoginProfile | ExchangeProfile
  call: { path: string; body: string }
  submitLabel: string
  variant: 'default' | 'outline'
  run: (values: Record<string, string>) => Promise<string | null>
}) {
  const auth = useAuth()
  const fields = inputFields(call)
  const [values, setValues] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const busy = auth.busy?.profileId === profile.id

  async function submit(event: React.SyntheticEvent) {
    event.preventDefault()
    setError(null)
    const message = await run(values)
    // Secrets are never kept: gone as soon as the call is over, whatever the result.
    setValues((v) =>
      Object.fromEntries(
        Object.entries(v).filter(([name]) => !isSecretField(name)),
      ),
    )
    if (message) setError(message)
  }

  return (
    <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-3">
      {fields.map((name, i) => (
        <Field key={name} label={name}>
          <Input
            type={isSecretField(name) ? 'password' : 'text'}
            value={values[name] ?? ''}
            onChange={(e) =>
              setValues((v) => ({ ...v, [name]: e.target.value }))
            }
            autoComplete={isSecretField(name) ? 'off' : undefined}
            autoFocus={i === 0}
            spellCheck={false}
          />
        </Field>
      ))}
      {error && <Problem text={error} />}
      <div>
        <Button type="submit" variant={variant} disabled={busy}>
          {busy && <Loader2 className="animate-spin" />} {submitLabel}
        </Button>
      </div>
    </form>
  )
}

function SecretForm({ profile }: { profile: AuthProfile }) {
  const [value, setValue] = useState('')
  const [error, setError] = useState<string | null>(null)

  async function submit(event: React.SyntheticEvent) {
    event.preventDefault()
    setError(null)
    const message = await authStore.setSecret(profile.id, value)
    setValue('')
    if (message) setError(message)
  }

  const label =
    profile.kind === 'basic'
      ? `Password for ${profile.username}`
      : profile.kind === 'static'
        ? profile.headerName
        : ''
  return (
    <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-3">
      <Field label={label}>
        <Input
          type="password"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          autoComplete="off"
          spellCheck={false}
          required
        />
      </Field>
      {error && <Problem text={error} />}
      <div>
        <Button type="submit">Save in the keychain</Button>
      </div>
    </form>
  )
}

function ProfileSection({
  profile,
  parentName,
}: {
  profile: AuthProfile
  parentName?: string
}) {
  const auth = useAuth()
  const status = profileStatus(auth, profile)
  const [working, setWorking] = useState(false)
  const parentReady = parentName === undefined

  async function end() {
    setWorking(true)
    const problem = await authStore.logout(profile.id)
    setWorking(false)
    if (problem) toast.warning(`Signed out here. ${problem}`)
  }

  const endLabel =
    profile.kind === 'login'
      ? 'Log out'
      : profile.kind === 'exchange'
        ? 'Close session'
        : 'Remove'

  return (
    <section className="flex flex-col gap-3 rounded-2xl border p-4">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-sm font-semibold">{profile.name}</h3>
        <span className="text-xs text-muted-foreground">
          {KIND_LABEL[profile.kind]}
        </span>
      </div>

      {status.state === 'ready' && status.session && (
        <TokenCard title="Access token" token={status.session} />
      )}
      {status.state === 'ready' && !status.session && (
        <p className="text-sm text-muted-foreground">
          A value is saved in the system keychain and sent as{' '}
          <code className="font-mono text-xs">
            {profile.kind === 'basic'
              ? 'Authorization: Basic …'
              : profile.kind === 'static'
                ? `${profile.headerName}: ${profile.scheme ? `${profile.scheme} …` : '…'}`
                : ''}
          </code>
          .
        </p>
      )}
      {status.state === 'saved' && (
        <p className="text-sm text-muted-foreground">
          A login from an earlier run is saved, but the service did not answer.
          It will be used again on the next request. Or log in again below.
        </p>
      )}

      {status.state === 'ready' ? (
        <div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void end()}
            disabled={working}
          >
            {working && <Loader2 className="animate-spin" />} {endLabel}
          </Button>
        </div>
      ) : profile.kind === 'login' ? (
        <CallForm
          profile={profile}
          call={profile.login}
          submitLabel="Log in"
          variant="default"
          run={(values) => authStore.login(profile.id, values)}
        />
      ) : profile.kind === 'exchange' ? (
        parentReady ? (
          <CallForm
            profile={profile}
            call={profile.call}
            submitLabel="Open session"
            variant="outline"
            run={(values) => authStore.exchange(profile.id, values)}
          />
        ) : (
          <p className="text-sm text-muted-foreground">
            Sign in with {parentName} first.
          </p>
        )
      ) : (
        <SecretForm profile={profile} />
      )}
    </section>
  )
}

/** Every auth profile of the environment: sign in, see the token and its countdown, sign out. */
export function AuthDialog({
  open,
  onOpenChange,
  environment,
  operationsByService,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  environment: Environment
  operationsByService: Record<string, ParsedOperation[] | undefined>
}) {
  const auth = useAuth()
  const missing = missingAuthPaths(environment, operationsByService)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Auth · {environment.name}</DialogTitle>
          <DialogDescription>
            Access tokens stay in memory; refresh tokens, pasted tokens and
            passwords are kept in the system keychain. What you type into a
            login form is never stored.
          </DialogDescription>
        </DialogHeader>

        {auth.notice && (
          <p
            role="status"
            className="rounded-xl bg-warning-soft px-3 py-2 text-sm text-warning"
          >
            {auth.notice}
          </p>
        )}
        {missing.length > 0 && (
          <p
            role="status"
            className="rounded-xl bg-warning-soft px-3 py-2 text-sm text-warning"
          >
            Not in the service&apos;s spec: {missing.join('; ')}. Calls to these
            paths will probably fail.
          </p>
        )}
        {auth.busy?.action === 'restoring' && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> Restoring saved logins…
          </p>
        )}

        {environment.auth.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            This environment has no auth profiles. Add one in the environment
            settings.
          </p>
        ) : (
          environment.auth.map((profile) => {
            const parent =
              profile.kind === 'exchange'
                ? environment.auth.find((p) => p.id === profile.from)
                : undefined
            const parentWaiting =
              parent !== undefined &&
              profileStatus(auth, parent).state === 'none'
            return (
              <ProfileSection
                key={profile.id}
                profile={profile}
                parentName={parentWaiting ? parent.name : undefined}
              />
            )
          })
        )}
      </DialogContent>
    </Dialog>
  )
}
