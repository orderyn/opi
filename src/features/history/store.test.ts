import { describe, expect, it } from 'vitest'
import { newFormRow } from '#/features/request/draft'
import type { RequestDraft } from '#/features/request/draft'
import type { AppDataFile } from '#/lib/tauri'
import { HISTORY_LIMIT, HistoryStore } from './store'
import type { NewHistoryEntry } from './store'

const draft: RequestDraft = {
  path: {},
  query: {},
  header: {},
  extraQuery: [],
  extraHeaders: [
    { id: '1', name: 'Authorization', value: 'Bearer real-token' },
  ],
  body: '{"email":"a@b.test","rawPassword":"hunter22"}',
  form: [],
  auth: 'user',
}

function entry(n: number): NewHistoryEntry {
  return {
    environment: 'local',
    serviceId: 'auth',
    operationKey: 'POST /login',
    method: 'POST',
    url: `https://x.test/login?n=${n}`,
    status: 200,
    durationMs: n,
    draft,
  }
}

function memoryFile(initial: string | null = null) {
  const state = { content: initial, writes: 0 }
  const file: AppDataFile = {
    read: () => Promise.resolve(state.content),
    write: (content) => {
      state.content = content
      state.writes++
      return Promise.resolve()
    },
  }
  return { file, state }
}

describe('HistoryStore', () => {
  it('keeps newest first and persists', async () => {
    const mem = memoryFile()
    const store = new HistoryStore(mem.file, () => 1000)
    store.add(entry(1))
    store.add(entry(2))
    await store.flush()

    expect(store.getSnapshot().map((e) => e.durationMs)).toEqual([2, 1])
    expect(store.getSnapshot()[0].at).toBe(1000)

    const reloaded = new HistoryStore(mem.file)
    await reloaded.load()
    expect(reloaded.getSnapshot().map((e) => e.durationMs)).toEqual([2, 1])
  })

  it('never stores a password or a token, on disk or in memory', async () => {
    const mem = memoryFile()
    const store = new HistoryStore(mem.file)
    store.add(entry(1))
    await store.flush()

    const [stored] = store.getSnapshot()
    expect(stored.draft.body).toBe('{"email":"a@b.test","rawPassword":""}')
    expect(stored.draft.extraHeaders[0].value).toBe('Bearer ***')
    expect(mem.state.content).not.toContain('hunter22')
    expect(mem.state.content).not.toContain('real-token')
  })

  it('keeps only the last 200', () => {
    const store = new HistoryStore(memoryFile().file)
    for (let i = 0; i < HISTORY_LIMIT + 5; i++) store.add(entry(i))
    const list = store.getSnapshot()
    expect(list).toHaveLength(HISTORY_LIMIT)
    expect(list[0].durationMs).toBe(HISTORY_LIMIT + 4)
  })

  it('does not keep a huge body', () => {
    const store = new HistoryStore(memoryFile().file)
    store.add({ ...entry(1), draft: { ...draft, body: 'x'.repeat(30_000) } })
    expect(store.getSnapshot()[0].draft.body).toBe('')
  })

  it('clears, on disk too', async () => {
    const mem = memoryFile()
    const store = new HistoryStore(mem.file)
    store.add(entry(1))
    store.clear()
    await store.flush()
    expect(store.getSnapshot()).toEqual([])
    expect(mem.state.content).toBe('[]')
  })

  it('clears one environment and leaves the others', async () => {
    const store = new HistoryStore(memoryFile().file)
    store.add({ ...entry(1), environment: 'a' })
    store.add({ ...entry(2), environment: 'b' })
    store.clear('a')
    expect(store.getSnapshot().map((e) => e.environment)).toEqual(['b'])
  })

  it('starts empty from a missing or damaged file', async () => {
    for (const content of [null, '{not json', '{"a":1}']) {
      const store = new HistoryStore(memoryFile(content).file)
      await store.load()
      expect(store.getSnapshot()).toEqual([])
    }
  })
})

describe('HistoryStore with an older file', () => {
  it('fills in the form of an entry saved before form bodies existed', async () => {
    const { form: _form, ...older } = draft
    void _form
    const mem = memoryFile(
      JSON.stringify([{ ...entry(1), id: 'a', at: 1, draft: older }]),
    )
    const store = new HistoryStore(mem.file)

    await store.load()

    expect(store.getSnapshot()[0].draft.form).toEqual([])
  })

  it('keeps a file of a form by name, never by path', async () => {
    const mem = memoryFile()
    const store = new HistoryStore(mem.file, () => 1000)
    store.add({
      ...entry(1),
      draft: {
        ...draft,
        form: [
          newFormRow({
            name: 'file',
            kind: 'file',
            fileName: 'a.pdf',
            path: 'C:\\Users\\me\\a.pdf',
            size: 5,
          }),
        ],
      },
    })
    await store.flush()
    expect(mem.state.content).toContain('a.pdf')
    expect(mem.state.content).not.toContain('Users')
  })
})
