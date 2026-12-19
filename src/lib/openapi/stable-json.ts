/**
 * JSON with sorted keys, so the same data in a different key order gives the same text.
 * Dereferenced specs can contain cycles (a schema that refers to itself): a value that is
 * already being written higher up is replaced by a marker instead of looping forever.
 */
export function stableStringify(value: unknown): string {
  const ancestors: object[] = []

  function write(node: unknown): string {
    if (node === undefined) return 'null'
    if (node === null || typeof node !== 'object') {
      return JSON.stringify(node)
    }
    if (ancestors.includes(node)) return '"[circular]"'
    ancestors.push(node)
    let text: string
    if (Array.isArray(node)) {
      text = `[${node.map(write).join(',')}]`
    } else {
      const entries = Object.entries(node as Record<string, unknown>)
        .filter(([, v]) => v !== undefined)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, v]) => `${JSON.stringify(k)}:${write(v)}`)
      text = `{${entries.join(',')}}`
    }
    ancestors.pop()
    return text
  }

  return write(value)
}
