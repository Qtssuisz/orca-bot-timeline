import { assert, test } from 'orca/testing'
import { pickLocale, strings } from './i18n'
import { packedStore } from './storage'
import {
  buildNow,
  buildTimeline,
  classifyRow,
  dayKey,
  doingOf,
  noteOf,
  parsePs,
  Recorder,
  splitByDay,
  startOfDay,
  statusText,
  tidy,
  type Observed,
  type Store
} from './model'

function memStore(): Store & { data: Map<string, unknown> } {
  const data = new Map<string, unknown>()
  return {
    data,
    get: async (k) => (data.has(k) ? structuredClone(data.get(k)) : null),
    set: async (k, v) => void data.set(k, structuredClone(v)),
    delete: async (k) => void data.delete(k),
    keys: async () => [...data.keys()]
  }
}

const T0 = new Date(2026, 11, 13, 9, 0, 0).getTime()
const MIN = 60_000

function obs(key: string, state: Observed['state'], meta: Partial<Observed['meta']> = {}, since: number | null = null): Observed {
  return {
    key,
    state,
    since,
    meta: { name: key, host: 'local', bot: 'Ops bot', home: false, repo: 'web-app', path: `/p/${key}`, ...meta }
  }
}

test('classifyRow: waiting beats working, row status counts', () => {
  assert.equal(classifyRow({ status: 'inactive', agents: [{ state: 'done' }] }).state, 'idle')
  assert.equal(classifyRow({ status: 'working', agents: [{ state: 'done' }] }).state, 'work')
  const cs = (r: Parameters<typeof classifyRow>[0]) => {
    const { state, since } = classifyRow(r)
    return { state, since }
  }
  assert.deepEqual(cs({ status: 'active', agents: [{ state: 'working', stateStartedAt: 5 }] }), { state: 'work', since: 5 })
  assert.deepEqual(
    cs({ status: 'working', agents: [{ state: 'working', stateStartedAt: 5 }, { state: 'blocked', stateStartedAt: 9 }] }),
    { state: 'wait', since: 9 }
  )
  assert.equal(classifyRow({ status: 'permission' }).state, 'wait')
})

test('parsePs reads bot ownership and host scope from the CLI answer', () => {
  const out = parsePs(
    {
      ok: true,
      result: {
        hostScope: { hostIds: ['local', 'runtime:e1'], omittedHostIds: ['runtime:e2'], omittedHostSelectors: [{ hostId: 'runtime:e2', selector: '--environment lab2' }] },
        worktrees: [
          { worktreeId: 'folder:a', hostId: 'runtime:e1', displayName: 'Release PM', path: '/b/pm', bot: 'Release PM', botHome: true, status: 'inactive', agents: [] },
          { worktreeId: 'r::/w/x', hostId: 'runtime:e1', displayName: 'Add export', path: '/w/x', repo: 'api', bot: 'Release PM', status: 'working', agents: [{ state: 'working', stateStartedAt: 7 }] },
          { worktreeId: 'r::/w/y', hostId: 'local', displayName: 'loose', path: '/w/y', status: 'inactive' }
        ]
      }
    },
    (id) => id
  )
  assert.equal(out.observed.length, 3)
  assert.deepEqual(out.observed[0].meta, { name: 'Release PM', host: 'runtime:e1', bot: 'Release PM', home: true, repo: null, path: '/b/pm', agent: null })
  assert.equal(out.observed[1].key, 'runtime:e1|r::/w/x')
  assert.equal(out.observed[1].state, 'work')
  assert.equal(out.observed[2].meta.bot, null)
  assert.equal(out.observed[2].meta.host, 'local')
  assert.deepEqual(out.covered, ['local', 'runtime:e1'])
  assert.deepEqual(out.omitted, [{ host: 'runtime:e2', selector: '--environment lab2' }])
  assert.throws(() => parsePs({ ok: false, error: { message: 'no runtime' } }, (id) => id), /no runtime/)
})

test('splitByDay cuts at local midnight', () => {
  const late = new Date(2026, 11, 13, 23, 0).getTime()
  const parts = splitByDay(late, late + 3 * 60 * MIN)
  assert.equal(parts.length, 2)
  assert.equal(parts[0][1], startOfDay(late + 3 * 60 * MIN))
  assert.equal(dayKey(parts[1][0]), '2026-12-14')
})

test('recorder opens and closes segments and keeps coverage', async () => {
  const store = memStore()
  const rec = new Recorder(store, { gapMs: 90_000, retentionDays: 35 })
  await rec.load()
  await rec.observe('local', T0, [obs('a', 'work'), obs('b', 'idle')])
  await rec.observe('local', T0 + 30_000, [obs('a', 'work'), obs('b', 'wait', {}, T0 + 20_000)])
  await rec.observe('local', T0 + 60_000, [obs('a', 'idle'), obs('b', 'wait')])
  const q = await rec.query(startOfDay(T0), startOfDay(T0) + 86_400_000, T0 + 61_000)
  const a = q.segs.filter((s) => s.key === 'a')
  assert.deepEqual(a.map((s) => s.seg.slice(0, 3)), [[T0, T0 + 60_000, 'work']])
  const b = q.segs.filter((s) => s.key === 'b')
  // The agent's own timestamp wins when it falls inside the poll window.
  assert.deepEqual(b.map((s) => s.seg.slice(0, 3)), [[T0 + 20_000, T0 + 61_000, 'wait']])
  assert.deepEqual(q.cov.local, [[T0, T0 + 61_000]])
})

test('a silent host ends at its last poll and leaves a gap, not idle time', async () => {
  const store = memStore()
  const rec = new Recorder(store, { gapMs: 90_000, retentionDays: 35 })
  await rec.observe('h', T0, [obs('a', 'work')])
  await rec.observe('h', T0 + 30_000, [obs('a', 'work')])
  // Orca closed for an hour, then back.
  const back = T0 + 60 * MIN
  await rec.observe('h', back, [obs('a', 'work')])
  const q = await rec.query(startOfDay(T0), startOfDay(T0) + 86_400_000, back + 30_000)
  assert.deepEqual(
    q.segs.filter((s) => s.key === 'a').map((s) => s.seg.slice(0, 3)).sort((x, y) => (x[0] as number) - (y[0] as number)),
    [
      [T0, T0 + 30_000, 'work'],
      [back, back + 30_000, 'work']
    ]
  )
  assert.deepEqual(q.cov.h, [
    [T0, T0 + 30_000],
    [back, back + 30_000]
  ])
})

test('sweep closes a host that stopped answering', async () => {
  const store = memStore()
  const rec = new Recorder(store, { gapMs: 90_000, retentionDays: 35 })
  await rec.observe('h', T0, [obs('a', 'work')])
  await rec.observe('h', T0 + 30_000, [obs('a', 'work')])
  assert.deepEqual(await rec.sweep(T0 + 60_000), [])
  assert.deepEqual(await rec.sweep(T0 + 200_000), ['h'])
  assert.equal(rec.isLive('h', T0 + 200_000), false)
  const stored = store.data.get(`day:${dayKey(T0)}`) as { cov: Record<string, unknown> }
  assert.ok(stored.cov.h)
})

test('recorder state survives a reload', async () => {
  const store = memStore()
  const rec = new Recorder(store, { gapMs: 90_000, retentionDays: 35 })
  await rec.observe('local', T0, [obs('a', 'work')])
  const again = new Recorder(store, { gapMs: 90_000, retentionDays: 35 })
  await again.load()
  assert.deepEqual(again.live.hosts.local.open.a, ['work', T0, null])
  assert.equal(again.meta.a.name, 'a')
})

test('prune drops days past retention', async () => {
  const store = memStore()
  await store.set('day:2026-10-01', { segs: [], cov: {} })
  await store.set(`day:${dayKey(T0)}`, { segs: [], cov: {} })
  const rec = new Recorder(store, { gapMs: 90_000, retentionDays: 35 })
  assert.equal(await rec.prune(T0), 1)
  assert.deepEqual(await store.keys(), [`day:${dayKey(T0)}`])
})

test('a nearly full legacy day can close stale work and resume after a gap', async () => {
  const raw = memStore()
  const day = 'day:' + dayKey(T0)
  const legacy = { segs: [['a', T0, T0 + MIN, 1, { l: '' }]], cov: {} }
  const size = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).length
  legacy.segs[0][4] = { l: '界'.repeat(Math.floor((262144 - size(legacy)) / 3)) }
  const write = raw.set
  raw.set = async (k, v) => {
    assert.ok(size(v) <= 262144)
    await write(k, v)
  }
  await raw.set(day, legacy)
  const opts = { gapMs: 90000, retentionDays: 35 }
  const old = new Recorder(raw, opts)
  await old.observe('h', T0, [obs('b', 'work')])
  await old.observe('h', T0 + MIN, [obs('b', 'work')])
  const now = T0 + 2 * 86400000
  const rec = new Recorder(packedStore(raw), opts)
  await rec.load()
  assert.deepEqual(await rec.sweep(now), ['h'])
  await rec.observe('h', now, [obs('c', 'work')])
  await rec.observe('h', now + MIN, [])
  const again = new Recorder(packedStore(raw), opts)
  await again.load()
  const q = await again.query(T0, now + MIN, now + MIN)
  assert.deepEqual(q.segs.map(x => x.key), ['a', 'b', 'c'])
  assert.deepEqual(q.cov.h, [[T0, T0 + MIN], [now, now + MIN]])
})

test('multi-part data survives a failed replacement and prunes all its parts', async () => {
  const raw = memStore()
  const store = packedStore(raw)
  const k = 'day:2026-10-01'
  let seed = 123
  const body = Array.from({ length: 500000 }, () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return String.fromCharCode(48 + (seed >>> 26))
  }).join('')
  const write = raw.set
  let fail = false
  raw.set = async (key, v) => {
    assert.ok(new TextEncoder().encode(JSON.stringify(v)).length <= 262144)
    if (fail && key === k) throw new Error('interrupted')
    await write(key, v)
  }
  await store.set(k, body)
  assert.ok(raw.data.size > 1)
  assert.deepEqual(await store.keys(), [k])
  fail = true
  const result = await store.set(k, body + 'new').then(() => '', e => e.message)
  assert.equal(result, 'interrupted')
  assert.equal(await packedStore(raw).get(k), body)
  fail = false
  await store.set(k, body + 'new')
  assert.equal(await store.get(k), body + 'new')
  await new Recorder(store, { gapMs: 90000, retentionDays: 35 }).prune(T0)
  assert.equal(raw.data.size, 0)
})

test('buildTimeline: bot home is the main line, workers sit under it, unowned go to an unassigned lane', async () => {
  const store = memStore()
  const rec = new Recorder(store, { gapMs: 90_000, retentionDays: 35 })
  await rec.observe('local', T0, [
    obs('home', 'work', { home: true, name: 'Ops bot' }),
    obs('w1', 'work'),
    obs('w2', 'idle'),
    obs('loose', 'work', { bot: null }),
    obs('qa', 'idle', { bot: 'QA bot', home: true, name: 'QA bot' })
  ])
  const from = startOfDay(T0)
  const now = T0 + 30_000
  const tl = buildTimeline({
    now,
    from,
    to: from + 86_400_000,
    query: await rec.query(from, from + 86_400_000, now),
    meta: rec.meta,
    hosts: [{ id: 'local', label: 'This computer', ok: true, lastOkAt: now, error: null, ms: 200 }],
    cliError: null,
    openable: () => true
  })
  assert.deepEqual(
    tl.lanes.map((l) => [l.bot, l.unassigned, l.home?.name ?? null, l.workers.map((w) => w.name)]),
    [
      ['Ops bot', false, 'Ops bot', ['w1']],
      ['QA bot', false, 'QA bot', []],
      ['', true, null, ['loose']]
    ]
  )
  const snap = buildNow(now, rec.live, rec.meta, tl.hosts, null, 90_000, () => true)
  assert.equal(snap.work, 3)
  assert.equal(statusText(snap, strings('zh-CN')), '3 在干活')
  assert.equal(statusText({ work: 2, wait: 1 }, strings('zh-CN')), '2 在干活 · 1 等你')
  assert.equal(statusText({ work: 0, wait: 0 }, strings('en')), 'All bots idle')
})

test('a note on a workspace recorded before notes existed leaves no hole in the stored tuple', async () => {
  const store = memStore()
  await store.set('live', { v: 1, hosts: { local: { covStart: T0, hb: T0, open: { a: ['work', T0] } } } })
  const rec = new Recorder(store, { gapMs: 90_000, retentionDays: 35 })
  await rec.load()
  await rec.observe('local', T0 + 30_000, [{ ...obs('a', 'work'), note: { a: 'claude', t: '做时间轴' } }])
  const open = rec.live.hosts.local.open.a
  assert.equal(open.length, 4)
  assert.ok([...open.keys()].every((i) => i in open && open[i] !== undefined))
  assert.deepEqual(open[3], { a: 'claude', t: '做时间轴' })
})

test('tidy drops task set-up sentences and paths', () => {
  assert.equal(
    tidy('你是开发 worker，单号 JFIX-1213-B。完整派单在 /home/u/.orca/tasks/JFIX-1213-B.md。修复登录页超时', 90),
    '修复登录页超时'
  )
  assert.equal(tidy('你是开发 worker，单号 JFIX-1213-B。完整派单在 /ho…', 90), undefined)
  assert.equal(tidy('You are the QA worker for task 12. Full task in ~/tasks/12.md', 90), undefined)
  assert.equal(tidy('Fixed the retry in /w/app/src/login.ts; **all 14 tests pass**.', 90), 'Fixed the retry in login.ts; all 14 tests pass.')
  assert.equal(tidy('See https://example.com/a/b for details', 90), 'See https://example.com/a/b for details')
  assert.equal(tidy('完整派单在 /ho…', 90), undefined)
  assert.equal(tidy('x'.repeat(200), 20)?.length, 20)
})

test('doing prefers the last reply, falls back to the title, never repeats the name', () => {
  const note = noteOf({ state: 'working', taskTitle: '你是开发 worker，单号 A-1。完整派单在 /h/a.md', lastAssistantMessage: '迁移脚本写好了，等你批准跑数据库迁移。' })
  assert.equal(doingOf(note, ['A-1']), '迁移脚本写好了，等你批准跑数据库迁移。')
  assert.equal(doingOf({ t: 'Ops bot' }, ['Ops bot', 'Ops bot']), null)
  assert.equal(doingOf({ t: 'Add CSV export', l: 'You are the dev worker.' }, ['w1']), 'Add CSV export')
  assert.equal(doingOf(null, []), null)
})

test('the language setting overrides Orca\'s language', () => {
  assert.equal(strings(pickLocale('zh', 'en-US')).mainLine, '主线')
  assert.equal(strings(pickLocale('en', 'zh-CN')).mainLine, 'Home')
  assert.equal(strings(pickLocale('auto', 'zh-CN')).mainLine, '主线')
  assert.equal(strings(pickLocale(undefined, 'en-US')).working(2), '2 working')
})
