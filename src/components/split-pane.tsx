import { useRef, useState } from 'react'
import { cn } from '#/lib/utils'

const MIN = 0.15
const MAX = 0.85

/** Two panes one above the other with a draggable (and keyboard-adjustable) divider. */
export function SplitPane({
  top,
  bottom,
  initialRatio = 0.5,
  className,
}: {
  top: React.ReactNode
  bottom: React.ReactNode
  initialRatio?: number
  className?: string
}) {
  const container = useRef<HTMLDivElement>(null)
  const [ratio, setRatio] = useState(initialRatio)
  const [dragging, setDragging] = useState(false)
  const clamp = (value: number) => Math.min(MAX, Math.max(MIN, value))

  function onPointerMove(event: React.PointerEvent) {
    if (!dragging || !container.current) return
    const box = container.current.getBoundingClientRect()
    setRatio(clamp((event.clientY - box.top) / box.height))
  }

  return (
    <div
      ref={container}
      className={cn('flex h-full min-h-0 flex-col', className)}
    >
      <div
        className="min-h-0 overflow-hidden"
        style={{ flexBasis: `${ratio * 100}%` }}
      >
        {top}
      </div>
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-valuenow={Math.round(ratio * 100)}
        aria-valuemin={MIN * 100}
        aria-valuemax={MAX * 100}
        tabIndex={0}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          setDragging(true)
        }}
        onPointerMove={onPointerMove}
        onPointerUp={() => setDragging(false)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowUp') setRatio((r) => clamp(r - 0.03))
          if (e.key === 'ArrowDown') setRatio((r) => clamp(r + 0.03))
        }}
        className={cn(
          'relative z-10 h-1.5 shrink-0 cursor-row-resize touch-none border-y bg-muted transition-colors hover:bg-ring/40 focus-visible:bg-ring/50 focus-visible:outline-none',
          dragging && 'bg-ring/50',
        )}
      />
      <div className="min-h-0 flex-1 overflow-hidden">{bottom}</div>
    </div>
  )
}
