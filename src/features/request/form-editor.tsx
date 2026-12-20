import { FileUp, Plus, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '#/components/ui/button'
import { Input } from '#/components/ui/input'
import { describeError, pickUploadFiles } from '#/lib/tauri'
import type { PickedFile } from '#/lib/tauri'
import { newFormRow } from './draft'
import type { BodyMode, FormRow } from './draft'
import { formatBytes } from './response'

interface FormEditorProps {
  rows: FormRow[]
  mode: Exclude<BodyMode, 'text'>
  onChange: (rows: FormRow[]) => void
  /** Opens the file dialog; replaced in tests. */
  pick?: () => Promise<PickedFile[]>
}

/** The fields of a multipart/form-data or application/x-www-form-urlencoded body. */
export function FormEditor({
  rows,
  mode,
  onChange,
  pick = pickUploadFiles,
}: FormEditorProps) {
  const multipart = mode === 'multipart'
  const patch = (id: string, change: Partial<FormRow>) =>
    onChange(rows.map((r) => (r.id === id ? { ...r, ...change } : r)))

  async function choose(row: FormRow) {
    let files: PickedFile[]
    try {
      files = await pick()
    } catch (error) {
      toast.error(describeError(error))
      return
    }
    if (files.length === 0) return
    const [first, ...rest] = files
    const chosen = (file: PickedFile): Partial<FormRow> => ({
      kind: 'file',
      fileName: file.name,
      path: file.path,
      size: file.size,
    })
    const index = rows.findIndex((r) => r.id === row.id)
    if (index < 0) return
    const next = rows.map((r) =>
      r.id === row.id ? { ...r, ...chosen(first) } : r,
    )
    // several files for one field: the same field name again, one row each
    next.splice(
      index + 1,
      0,
      ...rest.map((file) =>
        newFormRow({
          name: row.name,
          contentType: row.contentType,
          ...chosen(file),
        }),
      ),
    )
    onChange(next)
  }

  return (
    <div className="flex flex-col gap-2">
      {rows.length === 0 && (
        <p className="text-sm text-muted-foreground">
          This body has no fields yet.
        </p>
      )}
      {rows.map((row) => {
        const needsFile = row.kind === 'file' && row.fileName && !row.path
        return (
          <div
            key={row.id}
            className={
              multipart
                ? 'grid grid-cols-[minmax(7rem,12rem)_5.5rem_1fr_9rem_auto] items-center gap-2'
                : 'grid grid-cols-[minmax(7rem,12rem)_1fr_auto] items-center gap-2'
            }
          >
            <Input
              value={row.name}
              onChange={(e) => patch(row.id, { name: e.target.value })}
              placeholder="field"
              aria-label="Field name"
              className="font-mono text-xs"
            />
            {multipart && (
              <select
                value={row.kind}
                onChange={(e) =>
                  patch(row.id, {
                    kind: e.target.value === 'file' ? 'file' : 'text',
                  })
                }
                aria-label="Field type"
                className="h-9 rounded-xl border bg-card px-2 text-xs outline-none focus-visible:ring-3 focus-visible:ring-ring/30"
              >
                <option value="text">Text</option>
                <option value="file">File</option>
              </select>
            )}
            {row.kind === 'file' ? (
              <div className="flex min-w-0 items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void choose(row)}
                  aria-label={`Choose a file for ${row.name || 'this field'}`}
                >
                  <FileUp /> {row.fileName ? 'Change' : 'Choose file…'}
                </Button>
                {row.fileName && (
                  <span
                    className={
                      needsFile
                        ? 'min-w-0 truncate text-xs text-warning'
                        : 'min-w-0 truncate text-xs text-muted-foreground'
                    }
                    title={needsFile ? undefined : row.path}
                  >
                    {row.fileName}
                    {needsFile
                      ? ': choose this file again'
                      : row.size > 0
                        ? ` (${formatBytes(row.size)})`
                        : ''}
                  </span>
                )}
              </div>
            ) : (
              <Input
                value={row.value}
                onChange={(e) => patch(row.id, { value: e.target.value })}
                placeholder="value"
                aria-label="Field value"
                className="font-mono text-xs"
              />
            )}
            {multipart && (
              <Input
                value={row.contentType}
                onChange={(e) => patch(row.id, { contentType: e.target.value })}
                placeholder="content type"
                aria-label="Part content type"
                className="font-mono text-xs"
              />
            )}
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Remove field"
              onClick={() => onChange(rows.filter((r) => r.id !== row.id))}
            >
              <X />
            </Button>
          </div>
        )
      })}
      <div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => onChange([...rows, newFormRow()])}
        >
          <Plus /> Add field
        </Button>
      </div>
    </div>
  )
}
