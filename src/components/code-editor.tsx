import { useEffect, useRef } from 'react'
import { basicSetup } from 'codemirror'
import { EditorState, Prec } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { json, jsonParseLinter } from '@codemirror/lang-json'
import { lintGutter, linter } from '@codemirror/lint'
import { tags } from '@lezer/highlight'
import { cn } from '#/lib/utils'

// Colours come from the app's CSS variables, so the editor follows the light/dark theme for free.
const theme = EditorView.theme({
  '&': {
    height: '100%',
    backgroundColor: 'transparent',
    color: 'var(--foreground)',
    fontSize: '12.5px',
  },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': {
    overflow: 'auto',
    fontFamily:
      "ui-monospace, 'Cascadia Code', 'Cascadia Mono', Consolas, monospace",
  },
  '.cm-content': { caretColor: 'var(--foreground)' },
  '.cm-cursor': { borderLeftColor: 'var(--foreground)' },
  '.cm-gutters': {
    backgroundColor: 'transparent',
    color: 'var(--muted-foreground)',
    border: 'none',
  },
  '.cm-activeLine': {
    backgroundColor: 'color-mix(in oklab, var(--muted) 60%, transparent)',
  },
  '.cm-activeLineGutter': { backgroundColor: 'transparent' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground':
    { backgroundColor: 'color-mix(in oklab, var(--primary) 28%, transparent)' },
  '.cm-foldPlaceholder': {
    backgroundColor: 'var(--muted)',
    border: 'none',
    color: 'var(--muted-foreground)',
  },
  '.cm-tooltip': {
    backgroundColor: 'var(--popover)',
    color: 'var(--popover-foreground)',
    border: '1px solid var(--border)',
    borderRadius: '8px',
  },
})

const highlight = syntaxHighlighting(
  HighlightStyle.define([
    { tag: tags.propertyName, color: 'var(--info)' },
    { tag: tags.string, color: 'var(--success)' },
    { tag: tags.number, color: 'var(--warning)' },
    { tag: [tags.bool, tags.null], color: 'var(--brand-ink)' },
    {
      tag: [tags.punctuation, tags.separator, tags.bracket],
      color: 'var(--muted-foreground)',
    },
  ]),
)

interface CodeEditorProps {
  value: string
  onChange?: (value: string) => void
  readOnly?: boolean
  /** JSON highlighting, and (when editable) a live syntax check. */
  json?: boolean
  /** Ctrl+Enter inside the editor. */
  onSubmit?: () => void
  ariaLabel?: string
  className?: string
}

/** A thin CodeMirror 6 wrapper: `value` in, `onChange` out. */
export function CodeEditor({
  value,
  onChange,
  readOnly = false,
  json: isJson = false,
  onSubmit,
  ariaLabel,
  className,
}: CodeEditorProps) {
  const host = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView | null>(null)
  // latest callbacks, so the editor is not rebuilt when the parent re-renders
  const onChangeRef = useRef(onChange)
  const onSubmitRef = useRef(onSubmit)
  onChangeRef.current = onChange
  onSubmitRef.current = onSubmit

  useEffect(() => {
    const extensions = [
      basicSetup,
      theme,
      highlight,
      EditorView.lineWrapping,
      EditorState.readOnly.of(readOnly),
      EditorView.editable.of(!readOnly),
      Prec.highest(
        keymap.of([
          {
            key: 'Mod-Enter',
            run: () => {
              onSubmitRef.current?.()
              return onSubmitRef.current !== undefined
            },
          },
        ]),
      ),
      EditorView.updateListener.of((update) => {
        if (update.docChanged)
          onChangeRef.current?.(update.state.doc.toString())
      }),
    ]
    if (isJson) extensions.push(json())
    if (isJson && !readOnly)
      extensions.push(linter(jsonParseLinter()), lintGutter())
    if (ariaLabel) {
      extensions.push(
        EditorView.contentAttributes.of({ 'aria-label': ariaLabel }),
      )
    }

    const editor = new EditorView({
      parent: host.current!,
      state: EditorState.create({ doc: value, extensions }),
    })
    view.current = editor
    return () => {
      editor.destroy()
      view.current = null
    }
    // `value` is only the starting text here; later changes are applied by the effect below.
  }, [readOnly, isJson, ariaLabel])

  // A value that did not come from typing (Reset to example, a new response): replace the text.
  useEffect(() => {
    const editor = view.current
    if (editor && editor.state.doc.toString() !== value) {
      editor.dispatch({
        changes: { from: 0, to: editor.state.doc.length, insert: value },
      })
    }
  }, [value])

  return <div ref={host} className={cn('min-h-0 overflow-hidden', className)} />
}
