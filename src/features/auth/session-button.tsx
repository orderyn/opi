import { KeyRound } from 'lucide-react'
import type { AuthProfile } from './profile'
import { profileStatus } from './status'
import { expiryText } from './format'
import { useAuth } from './use-auth'
import { useNow } from './use-now'

/** One line at the bottom of the sidebar: which profiles are signed in, and for how long. Opens the auth dialog. */
export function SessionButton({
  profiles,
  onClick,
}: {
  profiles: AuthProfile[]
  onClick: () => void
}) {
  const auth = useAuth()
  const now = useNow()

  const active = profiles.flatMap((profile) => {
    const status = profileStatus(auth, profile)
    if (status.state === 'none') return []
    const left = status.session
      ? ` ${expiryText(status.session.expiresAt, now)}`
      : status.state === 'saved'
        ? ' (saved)'
        : ''
    return [`${profile.name}${left}`]
  })

  let text = profiles.length === 0 ? 'No auth profiles' : 'Not signed in'
  if (auth.busy?.action === 'restoring') text = 'Restoring logins…'
  else if (active.length > 0) text = active.join(' · ')
  else if (auth.notice) text = auth.notice

  return (
    <button
      type="button"
      onClick={onClick}
      className="mx-3 flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs text-sidebar-muted hover:bg-sidebar-accent"
    >
      <KeyRound className="size-3.5 shrink-0" />
      <span className="truncate">{text}</span>
    </button>
  )
}
