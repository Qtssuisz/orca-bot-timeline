import { assert, mockHost, mountWorker, test } from 'orca/testing'
import * as main from './worker'
import { CliError } from './cli'

const T0 = new Date(2026, 11, 13, 10, 0, 0).getTime()

const ENV = 'runtime:env-1'

function psAnswer(rows: unknown[], hostIds: string[], omitted: string[] = []) {
  return {
    ok: true,
    result: {
      worktrees: rows,
      hostScope: {
        hostIds,
        omittedHostIds: omitted,
        omittedHostSelectors: omitted.map((hostId) => ({ hostId, selector: '--environment build-server' }))
      }
    }
  }
}

const localRows = [
  { worktreeId: 'folder:ops', hostId: 'local', displayName: 'Ops bot', path: '/u/.orca/bots/ops', bot: 'Ops bot', botHome: true, status: 'working', agents: [{ state: 'working', stateStartedAt: T0 - 5000 }] },
  { worktreeId: 'r::/w/tl', hostId: 'local', displayName: 'Fix flaky login test', path: '/w/tl', repo: 'web-app', bot: 'Ops bot', status: 'inactive', agents: [{ state: 'blocked', stateStartedAt: T0 - 1000 }] }
]
const serverRows = (hostId: string) => [
  { worktreeId: 'folder:pm', hostId, displayName: 'Release PM', path: '/srv/.orca/bots/release-pm', bot: 'Release PM', botHome: true, status: 'inactive', agents: [] },
  { worktreeId: 'r::/h/x', hostId, displayName: 'Add CSV export', path: '/h/x', repo: 'api', bot: 'Release PM', status: 'working', agents: [{ state: 'working', stateStartedAt: T0 - 9000 }] }
]

type Mode = 'together' | 'omitted' | 'omitted-down' | 'main-timeout'

const FILE = '/u/.orca/bot-timeline/Bot Timeline'

function setup(opts: { mode?: Mode; noCli?: boolean; openFails?: number; locale?: string } = {}) {
  const mode = opts.mode ?? 'together'
  const calls: string[][] = []
  let openFails = opts.openFails ?? 0
  main.setDeps({
    now: () => T0,
    timers: false,
    locale: () => opts.locale ?? 'en-US',
    findCli: () => (opts.noCli ? null : '/usr/local/bin/orca'),
    timelineFile: (name) => `/u/.orca/bot-timeline/${name}`,
    run: async (_bin, args) => {
      calls.push(args)
      if (args[0] === 'environment') return { json: { ok: true, result: { environments: [{ id: 'env-1', name: 'build-server' }] } }, ms: 5 }
      if (args[0] === 'plugin' && args[1] === 'list') {
        return {
          json: { ok: true, result: { plugins: [
            { pluginKey: 'acme.other', status: 'running', customEditors: [{ id: 'timeline', filenames: [] }] },
            { pluginKey: 'local.bot-timeline', status: 'running', customEditors: [{ id: 'timeline', filenames: ['Bot Timeline', 'Bot 时间轴'] }] }
          ] } },
          ms: 5
        }
      }
      if (args[0] === 'plugin' && args[1] === 'open') {
        if (openFails > 0) {
          openFails--
          throw new CliError('No workspace shows the file', 'failed')
        }
        return { json: { ok: true, result: {} }, ms: 5 }
      }
      if (args.includes('--environment')) {
        if (mode === 'omitted-down') throw new CliError('no answer in 20 s', 'timeout', 20)
        return { json: psAnswer(serverRows('local'), ['local']), ms: 400 }
      }
      if (mode === 'main-timeout') throw new CliError('no answer in 20 s', 'timeout', 20)
      if (mode === 'together') return { json: psAnswer([...localRows, ...serverRows(ENV)], ['local', ENV]), ms: 330 }
      return { json: psAnswer(localRows, ['local'], [ENV]), ms: 250 }
    }
  })
  return calls
}

async function started() {
  await (main.default as unknown as { ready?: Promise<unknown> }).ready
}

const host = (hidden = false, settings: Record<string, string> = {}) =>
  mockHost({
    settings,
    results: {
      'project.list': {
        projects: [{ id: 'p-tl', name: 'bot-timeline', kind: 'folder', hostId: 'local', path: main.TIMELINE_DIR, hidden }],
        truncated: false
      },
      'project.setHidden': { hostId: 'local', hidden: true },
      'workspace.list': {
        workspaces: [
          { id: 'identity:wt2:local:1', kind: 'worktree', name: 'main', path: '/w/main', branch: 'main', hostId: 'local' },
          { id: 'identity:wt2:local:2', kind: 'worktree', name: 'Fix flaky login test', path: '/w/tl', branch: 'x', hostId: 'local' }
        ],
        truncated: false
      },
      'editor.open': { opened: true },
      'workspace.open': { opened: true }
    }
  })

test('polls this computer and a paired server, attributes workers to bots, updates the status bar', async () => {
  const calls = setup()
  const h = host()
  const worker = await mountWorker(main, { host: h })
  await started()
  // One call covers both hosts; no separate --environment call is needed.
  assert.deepEqual(calls.filter((a) => a[0] === 'worktree').map((a) => a.join(' ')), ['worktree ps --since 3h --limit 500 --json'])
  const snap = await worker.request('now.get')
  assert.equal(snap.work, 2)
  assert.equal(snap.wait, 1)
  assert.deepEqual(
    snap.hosts.map((x) => [x.label, x.ok]),
    [
      ['This computer', true],
      ['build-server', true]
    ]
  )
  const tl = await worker.request('timeline.get', { from: T0 - 3_600_000, to: T0 + 3_600_000 })
  assert.deepEqual(
    tl.lanes.map((l) => [l.hostLabel, l.bot, l.home?.segs.length ?? 0, l.workers.map((w) => w.name)]),
    [
      ['This computer', 'Ops bot', 1, ['Fix flaky login test']],
      ['build-server', 'Release PM', 0, ['Add CSV export']]
    ]
  )
  const bar = h.callsOf('statusBar.update').at(-1) as { text: string; tone: string }
  assert.equal(bar.text, '2 working · 1 waiting')
  assert.equal(bar.tone, 'warning')
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('a host the main call omits gets its own --environment poll', async () => {
  const calls = setup({ mode: 'omitted' })
  const worker = await mountWorker(main, { host: host() })
  await started()
  // First round notices the server is omitted; the next round asks it directly.
  await worker.request('poll.now')
  assert.ok(calls.some((a) => a.join(' ') === 'worktree ps --since 3h --limit 500 --json --environment build-server'))
  const snap = await worker.request('now.get')
  assert.deepEqual(snap.hosts.map((x) => [x.label, x.ok]), [['This computer', true], ['build-server', true]])
  assert.equal(snap.work, 2)
  const tl = await worker.request('timeline.get', { from: T0 - 3_600_000, to: T0 + 3_600_000 })
  assert.equal(tl.lanes.find((l) => l.bot === 'Release PM')?.hostLabel, 'build-server')
  await worker.deactivate()
})

test('a paired server timing out skips the round and says so', async () => {
  setup({ mode: 'omitted-down' })
  const worker = await mountWorker(main, { host: host() })
  await started()
  await worker.request('poll.now')
  const snap = await worker.request('now.get')
  const server = snap.hosts.find((x) => x.label === 'build-server')
  assert.equal(server?.ok, false)
  assert.match(server?.error ?? '', /build-server is unreachable/)
  assert.equal(snap.work, 1)
  await worker.deactivate()
})

test('a timed-out main call marks the hosts it covered', async () => {
  setup({ mode: 'main-timeout' })
  const worker = await mountWorker(main, { host: host() })
  await started()
  const snap = await worker.request('now.get')
  assert.match(snap.hosts[0].error ?? '', /This computer is unreachable \(no answer in 20 s\)/)
  await worker.deactivate()
})

test('a failed open shows in the status bar instead of doing nothing', async () => {
  setup({ openFails: 9 })
  const h = host()
  const worker = await mountWorker(main, { host: h })
  await started()
  const msg = await worker.command('open')
  assert.match(String(msg), /Cannot open Bot Timeline: No workspace shows the file/)
  const bar = h.callsOf('statusBar.update').at(-1) as { text: string; tone: string }
  assert.equal(bar.tone, 'warning')
  assert.match(bar.text, /Cannot open/)
  await worker.deactivate()
})

test('missing orca CLI is reported plainly', async () => {
  setup({ noCli: true })
  const h = host()
  const worker = await mountWorker(main, { host: h })
  await started()
  const snap = await worker.request('now.get')
  assert.match(snap.cliError ?? '', /Cannot find the orca CLI/)
  const bar = h.callsOf('statusBar.update').at(-1) as { tone: string }
  assert.equal(bar.tone, 'danger')
  await worker.deactivate()
})

test('opens the timeline from its own folder, hides that folder, and reveals local workspaces', async () => {
  const calls = setup()
  const h = host()
  const worker = await mountWorker(main, { host: h })
  await started()
  assert.equal(await worker.command('open'), 'Opened Bot Timeline')
  // The CLI opens a file anywhere (the plugin API only opens files inside a workspace).
  assert.deepEqual(calls.find((a) => a[1] === 'open'), ['plugin', 'open', 'local.bot-timeline', '--editor', FILE, '--json'])
  assert.deepEqual(h.callsOf('project.setHidden'), [{ projectId: 'p-tl', hidden: true }])
  assert.deepEqual(h.callsOf('editor.open'), [])
  const local = await worker.request('workspace.reveal', { key: 'local|r::/w/tl' })
  assert.deepEqual(local, { opened: true, message: null })
  assert.deepEqual(h.callsOf('workspace.open')[0], { workspaceId: 'identity:wt2:local:2' })
  const remote = await worker.request('workspace.reveal', { key: `${ENV}|r::/h/x` })
  assert.equal(remote.opened, false)
  assert.match(remote.message ?? '', /build-server/)
  await worker.deactivate()
})

test('when opening fails with the folder hidden, it shows the folder again and stops hiding it', async () => {
  const calls = setup({ openFails: 1 })
  const h = host(true)
  const worker = await mountWorker(main, { host: h })
  await started()
  assert.equal(await worker.command('open'), 'Opened Bot Timeline')
  assert.equal(calls.filter((a) => a[1] === 'open').length, 2)
  assert.deepEqual(h.callsOf('project.setHidden'), [{ projectId: 'p-tl', hidden: false }])
  await worker.deactivate()
})

test('speaks the language the panel reports', async () => {
  setup({ locale: 'en-US' })
  const h = host()
  const worker = await mountWorker(main, { host: h })
  await started()
  const snap = await worker.request('now.get', { locale: 'zh-CN' })
  assert.equal(snap.hosts[0].label, '本机')
  const bar = h.callsOf('statusBar.update').at(-1) as { text: string }
  assert.equal(bar.text, '2 在干活 · 1 等你')
  await worker.deactivate()
})

test('the language setting wins over Orca\'s language', async () => {
  setup({ locale: 'en-US' })
  const h = host(false, { language: 'zh' })
  const worker = await mountWorker(main, { host: h })
  await started()
  const snap = await worker.request('now.get', { locale: 'en-US' })
  assert.equal(snap.hosts[0].label, '本机')
  const bar = h.callsOf('statusBar.update').at(-1) as { text: string }
  assert.equal(bar.text, '2 在干活 · 1 等你')
  await worker.deactivate()
})
