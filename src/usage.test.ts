import { assert, test } from 'orca/testing'
import { buildTimeline, type MetaRec, type Store } from './model'
import { claudeProjectDir, parseClaudeLines, parseCodexLines, UsageBook, UsageScanner, type FileCursor, type FsDeps } from './usage'

function memStore(): Store {
  const data = new Map<string, unknown>()
  return {
    get: async (k) => (data.has(k) ? structuredClone(data.get(k)) : null),
    set: async (k, v) => void data.set(k, structuredClone(v)),
    delete: async (k) => void data.delete(k),
    keys: async () => [...data.keys()]
  }
}

const T0 = new Date(2026, 11, 13, 9, 0, 0).getTime()
const iso = (t: number) => new Date(t).toISOString()

const claudeLine = (t: number, id: string, out: number, model = 'claude-opus-5-5') =>
  JSON.stringify({
    type: 'assistant',
    timestamp: iso(t),
    message: { id, model, usage: { input_tokens: 10, cache_creation_input_tokens: 100, cache_read_input_tokens: 1000, output_tokens: out } }
  })

test('Claude lines of one message count once, by what grew', () => {
  const cur: FileCursor = { o: 0 }
  const text = [
    claudeLine(T0, 'm1', 5),
    claudeLine(T0 + 1000, 'm1', 40),
    JSON.stringify({ type: 'user', timestamp: iso(T0 + 2000), message: { content: 'usage "assistant" mentioned in text' } }),
    claudeLine(T0 + 3000, 'm2', 7, '<synthetic>'),
    ''
  ].join('\n')
  const ev = parseClaudeLines(text, cur, 0)
  assert.deepEqual(
    ev.map((e) => [e.input, e.cacheWrite, e.cacheRead, e.output, e.model]),
    [
      [10, 100, 1000, 5, 'claude-opus-5-5'],
      [0, 0, 0, 35, 'claude-opus-5-5'],
      [10, 100, 1000, 7, null]
    ]
  )
  // The same message seen again in the next read adds nothing.
  assert.deepEqual(parseClaudeLines(claudeLine(T0 + 4000, 'm2', 7), cur, 0), [])
  // Before the window: counted as seen, not reported.
  assert.deepEqual(parseClaudeLines(claudeLine(T0, 'm9', 1), { o: 0 }, T0 + 1), [])
})

test('Codex running totals turn into per-step use with the turn model', () => {
  const cur: FileCursor = { o: 0 }
  const tc = (t: number, total: number, out: number) =>
    JSON.stringify({ timestamp: iso(t), type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { input_tokens: total - out, cached_input_tokens: (total - out) / 2, output_tokens: out, total_tokens: total } } } })
  const text = [
    JSON.stringify({ timestamp: iso(T0), type: 'session_meta', payload: { cwd: '/w/x' } }),
    JSON.stringify({ timestamp: iso(T0), type: 'turn_context', payload: { model: 'gpt-5.2-codex', cwd: '/w/x' } }),
    tc(T0 + 1000, 1000, 50),
    tc(T0 + 2000, 1000, 50),
    tc(T0 + 3000, 1600, 80)
  ].join('\n')
  const ev = parseCodexLines(text, cur, 0)
  assert.equal(cur.cwd, '/w/x')
  // Codex counts cached input inside input_tokens; it is split out as a cache read.
  assert.deepEqual(
    ev.map((e) => [e.input, e.cacheRead, e.output, e.model]),
    [
      [475, 475, 50, 'gpt-5.2-codex'],
      [285, 285, 30, 'gpt-5.2-codex']
    ]
  )
})

test('scanner reads only new bytes, maps logs to workspaces, and blocks get their tokens', async () => {
  const files = new Map<string, string>()
  const home = '/h'
  const wsPath = '/home/dev/orca/workspaces/web/fish'
  const cdir = `${home}/.claude/projects/${claudeProjectDir(wsPath)}`
  files.set(`${cdir}/s1.jsonl`, `${claudeLine(T0 + 60_000, 'a', 10)}\n`)
  const d = new Date(T0)
  const codexDir = `${home}/.codex/sessions/${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`
  files.set(
    `${codexDir}/rollout-1.jsonl`,
    [
      JSON.stringify({ timestamp: iso(T0), type: 'session_meta', payload: { cwd: '/w/cx/sub' } }),
      JSON.stringify({ timestamp: iso(T0), type: 'turn_context', payload: { model: 'gpt-5.2-codex' } }),
      JSON.stringify({ timestamp: iso(T0 + 120_000), type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { input_tokens: 480, output_tokens: 20, total_tokens: 500 } } } }),
      ''
    ].join('\n')
  )
  const dirs = new Set([`${home}/.codex/sessions`, cdir, codexDir])
  const fs: FsDeps = {
    home,
    list: (dir) => (dirs.has(dir) ? [...files.keys()].filter((f) => f.startsWith(`${dir}/`)).map((f) => f.slice(dir.length + 1)) : null),
    stat: (p) => (dirs.has(p) ? { size: 0, mtimeMs: T0, dir: true } : files.has(p) ? { size: files.get(p)!.length, mtimeMs: T0, dir: false } : null),
    read: (p, o) => {
      const text = (files.get(p) ?? '').slice(o)
      const cut = text.lastIndexOf('\n')
      return cut < 0 ? { text: '', bytes: 0 } : { text: text.slice(0, cut + 1), bytes: cut + 1 }
    }
  }
  const store = memStore()
  const book = new UsageBook(store)
  const scanner = new UsageScanner(store, book, fs, 35)
  const rows = [
    { key: 'local|fish', path: wsPath, agent: 'claude' },
    { key: 'local|cx', path: '/w/cx', agent: 'codex' },
    { key: 'local|other', path: '/w/none', agent: 'claude' }
  ]
  const r1 = await scanner.scan(T0 + 10 * 60_000, rows)
  assert.deepEqual(r1?.known.sort(), ['local|cx', 'local|fish'])
  files.set(`${cdir}/s1.jsonl`, `${files.get(`${cdir}/s1.jsonl`)}${claudeLine(T0 + 5 * 60_000, 'b', 20)}\n`)
  const r2 = await scanner.scan(T0 + 11 * 60_000, rows)
  assert.equal(r2?.bytes, claudeLine(T0 + 5 * 60_000, 'b', 20).length + 1)

  const usage = await book.query(T0 - 60 * 60_000, T0 + 60 * 60_000)
  const meta: Record<string, MetaRec> = {
    'local|fish': { name: 'fish', host: 'local', bot: 'B', home: false, repo: 'P', path: wsPath, agent: 'claude', seen: T0 },
    'local|other': { name: 'other', host: 'local', bot: 'B', home: false, repo: 'P', path: '/w/none', agent: 'claude', seen: T0 },
    'h|r': { name: 'remote', host: 'h', bot: 'B', home: false, repo: 'P', path: '/r', agent: 'codex', seen: T0 }
  }
  const tl = buildTimeline({
    now: T0 + 11 * 60_000,
    from: T0 - 60 * 60_000,
    to: T0 + 60 * 60_000,
    query: {
      segs: [
        { key: 'local|fish', seg: [T0 + 30_000, T0 + 2 * 60_000, 'work'] },
        { key: 'local|fish', seg: [T0 + 4 * 60_000, T0 + 6 * 60_000, 'work'] },
        { key: 'local|other', seg: [T0, T0 + 60_000, 'work'] },
        { key: 'h|r', seg: [T0, T0 + 60_000, 'work'] }
      ],
      cov: {}
    },
    meta,
    hosts: [],
    cliError: null,
    openable: () => true,
    usage,
    tokenKeys: new Set(r1!.known)
  })
  const rowsOut = tl.lanes.flatMap((l) => l.workers)
  const fish = rowsOut.find((r) => r.key === 'local|fish')!
  // Each line: input 10 + cache write 100 + output n (cache reads kept apart).
  assert.deepEqual(fish.segs.map((s) => s[3]?.use), [
    { input: 10, cacheWrite: 100, cacheRead: 1000, output: 10 },
    { input: 10, cacheWrite: 100, cacheRead: 1000, output: 20 }
  ])
  assert.deepEqual(fish.use, { input: 20, cacheWrite: 200, cacheRead: 2000, output: 30 })
  assert.deepEqual(fish.models, ['claude-opus-5-5'])
  // No logs found / another host: no data, never 0.
  assert.equal(rowsOut.find((r) => r.key === 'local|other')!.use, null)
  const remote = rowsOut.find((r) => r.key === 'h|r')!
  assert.equal(remote.use, null)
  assert.equal(remote.segs[0][3]?.use, null)
  assert.equal(remote.segs[0][3]?.agent, 'codex')
})

test('row totals count from sumFrom, blocks still get their own share', async () => {
  const meta: Record<string, MetaRec> = { 'local|a': { name: 'a', host: 'local', bot: 'B', home: false, repo: null, path: '/a', agent: 'claude', seen: T0 } }
  const usage = new Map([['local|a', [[T0 - 3_600_000, 1, 2, 3, 4, 'm'], [T0 + 60_000, 10, 20, 30, 40, 'm']] as [number, number, number, number, number, string | null][]]])
  const tl = buildTimeline({
    now: T0 + 120_000,
    from: T0 - 7_200_000,
    to: T0 + 3_600_000,
    sumFrom: T0,
    query: { segs: [{ key: 'local|a', seg: [T0 - 3_600_000, T0 + 120_000, 'work'] }], cov: {} },
    meta,
    hosts: [],
    cliError: null,
    openable: () => true,
    usage,
    tokenKeys: new Set(['local|a'])
  })
  const row = tl.lanes[0].workers[0]
  assert.deepEqual(row.use, { input: 10, cacheWrite: 20, cacheRead: 30, output: 40 })
  assert.deepEqual(row.segs[0][3]?.use, { input: 11, cacheWrite: 22, cacheRead: 33, output: 44 })
})
