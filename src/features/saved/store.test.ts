import { describe, expect, it } from 'vitest'
import type { ParsedOperation } from '#/lib/openapi/types'
import type { SavedFile, WorkspaceApi } from '#/lib/tauri'
import { parseSaved, serializeSaved } from './model'
import type { SavedRequest } from './model'
import { SavedStore } from './store'

function memoryWorkspace(initial: SavedFile[] = []) {
  const files = new Map(initial.map((f) => [f.path, f.content]))
  const api: WorkspaceApi = {
    info: () => Promise.resolve({ path: 'W', isDefault: true }),
    choose: () => Promise.resolve(null),
    reset: () => Promise.resolve({ path: 'W', isDefault: true }),
    list: () =>
      Promise.resolve([...files].map(([path, content]) => ({ path, content }))),
    write: (path, content) => {
      files.set(path, content)
      return Promise.resolve()
    },
    remove: (path) => {
      files.delete(path)
      return Promise.resolve()
    },
  }
  return { api, files }
}

const base: SavedRequest = {
  name: 'Create product',
  service: 'product',
  operation: { operationId: 'createProduct', method: 'POST', path: '/p' },
  auth: 'vendor',
  params: { path: {}, query: {}, headers: {} },
  extra: { query: [], headers: [] },
  body: '{}',
  form: [],
}

function op(
  method: ParsedOperation['method'],
  path: string,
  operationId: string,
): ParsedOperation {
  return {
    key: `${method} ${path}`,
    method,
    path,
    operationId,
    summary: undefined,
    tags: [],
    deprecated: false,
    parameters: [],
    requestBody: undefined,
    responses: {},
    signature: '',
  }
}

describe('SavedStore', () => {
  it('loads files and flags the ones it cannot read', async () => {
    const ws = memoryWorkspace([
      { path: 'saved/product/a.opi.yaml', content: serializeSaved(base) },
      { path: 'saved/product/bad.opi.yaml', content: 'name: [' },
    ])
    const store = new SavedStore(ws.api)

    await store.load()

    const [a, bad] = store.getSnapshot().items
    expect(a.saved?.name).toBe('Create product')
    expect(bad.saved).toBeNull()
    expect(bad.error).toBeTruthy()
    expect(store.getSnapshot().workspace?.path).toBe('W')
  })

  it('saves a new request to a file named after it, then over the same file', async () => {
    const ws = memoryWorkspace()
    const store = new SavedStore(ws.api)

    const path = await store.save(base)
    expect(path).toBe('saved/product/create-product.opi.yaml')

    await store.save({ ...base, body: '{"a":1}' }, path)
    expect([...ws.files.keys()]).toEqual([path])
    const text = ws.files.get(path)!
    expect(parseSaved(text)).toMatchObject({
      ok: true,
      saved: { body: '{"a":1}' },
    })
  })

  it('does not overwrite another request with the same name', async () => {
    const ws = memoryWorkspace()
    const store = new SavedStore(ws.api)
    const first = await store.save(base)
    const second = await store.save(base)
    expect(second).not.toBe(first)
    expect(ws.files.size).toBe(2)
  })

  it('renames the request and moves its file', async () => {
    const ws = memoryWorkspace()
    const store = new SavedStore(ws.api)
    const path = await store.save(base)

    const next = await store.rename(path, 'Create a product')

    expect(next).toBe('saved/product/create-a-product.opi.yaml')
    expect([...ws.files.keys()]).toEqual([next])
    expect(store.getSnapshot().items.map((i) => i.saved?.name)).toEqual([
      'Create a product',
    ])
  })

  it('duplicates, and deletes', async () => {
    const ws = memoryWorkspace()
    const store = new SavedStore(ws.api)
    const path = await store.save(base)

    const copy = await store.duplicate(path)
    expect(store.find(copy)?.saved?.name).toBe('Create product copy')
    expect(ws.files.size).toBe(2)

    await store.remove(path)
    expect([...ws.files.keys()]).toEqual([copy])
    expect(store.getSnapshot().items).toHaveLength(1)
  })

  it('re-links an orphan to another operation', async () => {
    const ws = memoryWorkspace()
    const store = new SavedStore(ws.api)
    const path = await store.save(base)

    await store.relink(path, op('POST', '/products', 'addProduct'))

    expect(store.find(path)?.saved?.operation).toEqual({
      operationId: 'addProduct',
      method: 'POST',
      path: '/products',
    })
  })

  it('quietly updates the operationId in the file when the spec renamed the method', async () => {
    const ws = memoryWorkspace()
    const store = new SavedStore(ws.api)
    const path = await store.save(base)
    let writes = 0
    const write = ws.api.write
    ws.api.write = (p, c) => {
      writes++
      return write(p, c)
    }

    const renamed = { product: [op('POST', '/p', 'addProduct')] }
    await store.syncOperations(renamed)
    await store.syncOperations(renamed)

    expect(parseSaved(ws.files.get(path)!)).toMatchObject({
      saved: { operation: { operationId: 'addProduct', path: '/p' } },
    })
    expect(writes).toBe(1)
  })

  it('leaves orphans and services without a spec alone', async () => {
    const ws = memoryWorkspace()
    const store = new SavedStore(ws.api)
    const path = await store.save(base)
    const before = ws.files.get(path)

    await store.syncOperations({ product: [op('GET', '/other', 'x')] })
    await store.syncOperations({ product: undefined })

    expect(ws.files.get(path)).toBe(before)
  })

  it('reports an unreadable workspace instead of throwing', async () => {
    const ws = memoryWorkspace()
    ws.api.list = () => Promise.reject('access denied')
    const store = new SavedStore(ws.api)
    await store.load()
    expect(store.getSnapshot()).toMatchObject({
      loaded: true,
      error: 'access denied',
    })
  })
})
