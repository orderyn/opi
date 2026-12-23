import { useEffect, useState } from 'react'
import { Copy, Minus, Square, X } from 'lucide-react'
import { isTauri } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { cn } from '#/lib/utils'

/** Tracks whether the window is maximised, so the middle button can show "restore". */
function useMaximized(): boolean {
  const [maximized, setMaximized] = useState(false)

  useEffect(() => {
    const window = getCurrentWindow()
    const sync = () => void window.isMaximized().then(setMaximized)
    sync()
    // The listener is registered asynchronously: if this effect is cleaned up first, remove it at once.
    let removed = false
    let unlisten: (() => void) | undefined
    void window.onResized(sync).then((fn) => {
      if (removed) fn()
      else unlisten = fn
    })
    return () => {
      removed = true
      unlisten?.()
    }
  }, [])

  return maximized
}

function WindowButton({
  label,
  onClick,
  danger = false,
  children,
}: {
  label: string
  onClick: () => void
  danger?: boolean
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={cn(
        'inline-flex h-full w-12 items-center justify-center text-sidebar-muted outline-none transition-colors hover:text-sidebar-accent-foreground focus-visible:bg-sidebar-accent [&_svg]:size-4',
        danger
          ? 'hover:bg-destructive hover:text-white'
          : 'hover:bg-sidebar-accent',
      )}
    >
      {children}
    </button>
  )
}

function WindowControls() {
  const window = getCurrentWindow()
  const maximized = useMaximized()

  return (
    <div className="flex h-full">
      <WindowButton label="Minimize" onClick={() => void window.minimize()}>
        <Minus />
      </WindowButton>
      <WindowButton
        label={maximized ? 'Restore' : 'Maximize'}
        onClick={() => void window.toggleMaximize()}
      >
        {maximized ? (
          <Copy className="size-3.5!" />
        ) : (
          <Square className="size-3.5!" />
        )}
      </WindowButton>
      <WindowButton label="Close" onClick={() => void window.close()} danger>
        <X />
      </WindowButton>
    </div>
  )
}

/**
 * Replaces the native title bar (the window has `decorations: false`). The empty area is the
 * drag handle (`data-tauri-drag-region`; a double click maximises), the buttons sit outside it.
 */
export function AppBar() {
  return (
    <header
      data-tauri-drag-region
      className="flex h-9 shrink-0 items-center justify-between border-b border-sidebar-border bg-sidebar pl-3 text-sidebar-foreground select-none"
    >
      <div
        data-tauri-drag-region
        className="flex h-full flex-1 items-center gap-2"
      >
        {/* The favicon's cloud and prompt without its tile, in the sidebar's light accent: the brand purple is too dark on this bar. */}
        <svg
          viewBox="-2 -1 109 78"
          fill="currentColor"
          aria-hidden="true"
          className="pointer-events-none h-3.5 w-5 text-sidebar-primary"
        >
          <path
            fillRule="evenodd"
            d="M26 76A27 27 0 0 1 16.83 23.6A38 38 0 0 1 87.91 25.57A26 26 0 0 1 79 76zM35.75 23.98L50.75 37.98A5.5 5.5 0 0 1 50.75 46.02L35.75 60.02A5.5 5.5 0 0 1 28.25 51.98L38.94 42L28.25 32.02A5.5 5.5 0 0 1 35.75 23.98zM58 51.5h17a5.5 5.5 0 0 1 0 11h-17a5.5 5.5 0 0 1 0 -11z"
          />
        </svg>
        <span className="pointer-events-none font-heading text-sm font-semibold">
          Opi
        </span>
      </div>
      {/* Not in a Tauri window (plain browser during `bun run dev`): nothing to control. */}
      {isTauri() && <WindowControls />}
    </header>
  )
}
