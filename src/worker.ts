// Background recorder. Polls `orca worktree ps` on this computer and on every paired environment,
// turns what it sees into time segments in the plugin's storage, keeps the status bar item
// current, and answers the timeline editor and the sidebar panel.
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { OrcaWorkerApi } from 'orca/worker'
import { CliError, findOrcaCli, parseEnvironments, runOrcaJson } from './cli'
import { buildNow, buildTimeline, parsePs, Recorder, statusText, type Store, type WsMeta } from './model'
import { LANG_SETTING, pickLocale, strings, type Strings } from './i18n'
import type { HostInfo } from './protocol'
import { packedStore } from './storage'
import { KEY_CURSORS, KEY_USE_SCHEMA, USE_PREFIX, USE_SCHEMA, UsageBook, UsageScanner, type FsDeps } from './usage'

export const POLL_MS = 30_000
export const CLI_TIMEOUT_MS = 20_000
export const GAP_MS = 3 * POLL_MS
export const RETENTION_DAYS = 35
/** Rows active in this window; anything quieter is idle by definition. */
const PS_SINCE = '3h'
const ENV_REFRESH_MS = 10 * 60_000
const PRUNE_MS = 6 * 60 * 60_000
const EVENT_DEBOUNCE_MS = 1_500
const EVENT_MIN_GAP_MS = 5_000
/** Bump when the stored shape changes; older data is dropped. */
const SCHEMA = 2
/** Where the timeline's (empty) file lives: outside every repository, so opening it touches
 *  none of them. Orca shows it as a folder project, which the plugin hides from the sidebar. */
export const TIMELINE_DIR = join(homedir(), '.orca', 'bot-timeline')
/** Both names the editor takes (see `filenames` in the manifest); the first open picks one by
 *  Orca's language and keeps it. */
export const TIMELINE_NAMES = ['Bot Timeline', 'Bot 时间轴']
const KEY_HIDE = 'folder.hide'
const STATUS_ID = 'now'
/** Session logs are read at most this often (they only grow while agents work). */
const USAGE_MIN_GAP_MS = 15_000
/** Workspaces seen this recently get their logs read. */
const USAGE_ROW_WINDOW_MS = 2 * 24 * 60 * 60_000

interface Poller {
  id: string
  /** --environment value; null asks this computer's own runtime. */
  selector: string | null
  /** For a paired server's own answer: the host id its `local` rows get. */
  envHost: string | null
  inFlight: boolean
  lastStart: number
  /** Hosts the last answer spoke for (marked down when the call fails). */
  covers: string[]
}

export interface WorkerDeps {
  now: () => number
  findCli: () => string | null
  run: typeof runOrcaJson
  /** Makes sure the timeline file exists and returns its absolute path. */
  timelineFile: (preferred: string) => string
  /** The system language, used until a panel or the editor reports Orca's. */
  locale: () => string
  /** Set false in tests so no timers outlive them. */
  timers: boolean
  /** The agents' session logs on this computer (token use and model names). */
  fs: FsDeps
}

/** Read-only access to the session logs, cut at whole lines. */
const nodeFs: FsDeps = {
  home: process.env.HOME ?? null,
  list(dir) {
    try {
      return readdirSync(dir)
    } catch {
      return null
    }
  },
  stat(path) {
    try {
      const st = statSync(path)
      return { size: st.size, mtimeMs: st.mtimeMs, dir: st.isDirectory() }
    } catch {
      return null
    }
  },
  read(path, offset, max) {
    let fd: number | null = null
    try {
      fd = openSync(path, 'r')
      const buf = Buffer.alloc(max)
      const n = readSync(fd, buf, 0, max, offset)
      if (n <= 0) return { text: '', bytes: 0 }
      const cut = buf.lastIndexOf(10, n - 1)
      // No newline in a full chunk: a single enormous line; skip it whole.
      if (cut < 0) return n < max ? { text: '', bytes: 0 } : { text: '', bytes: n }
      return { text: buf.toString('utf8', 0, cut + 1), bytes: cut + 1 }
    } catch {
      return null
    } finally {
      if (fd !== null) closeSync(fd)
    }
  }
}

const defaultDeps: WorkerDeps = {
  now: () => Date.now(),
  findCli: () => findOrcaCli(),
  run: runOrcaJson,
  timelineFile: (preferred) => {
    for (const name of TIMELINE_NAMES) {
      const path = join(TIMELINE_DIR, name)
      if (existsSync(path)) return path
    }
    mkdirSync(TIMELINE_DIR, { recursive: true })
    const path = join(TIMELINE_DIR, preferred)
    writeFileSync(path, '{}\n')
    return path
  },
  locale: () => Intl.DateTimeFormat().resolvedOptions().locale,
  timers: true,
  fs: nodeFs
}

let deps: WorkerDeps = defaultDeps
/** Tests swap the clock, the CLI and the file check. */
export function setDeps(next: Partial<WorkerDeps>) {
  deps = { ...defaultDeps, ...next }
}

let stop: (() => void) | null = null

export default function activate(orca: OrcaWorkerApi): void {
  const store: Store = packedStore({
    get: (k) => orca.storage.get(k),
    set: (k, v) => orca.storage.set(k, v as never),
    delete: (k) => orca.storage.delete(k),
    keys: () => orca.storage.keys()
  })
  const recorder = new Recorder(store, { gapMs: GAP_MS, retentionDays: RETENTION_DAYS })
  const book = new UsageBook(store)
  const scanner = new UsageScanner(store, book, deps.fs, RETENTION_DAYS)
  /** Workspace keys whose token use this computer can read (their logs were found). */
  let tokenKeys = new Set<string>()
  let lastUsageScan = 0
  const hosts = new Map<string, HostInfo>()
  /** One CLI call each. `main` asks this computer's runtime, which also reaches the runtimes it is
   *  connected to; a host it reports as omitted gets its own `--environment` poller. */
  const pollers = new Map<string, Poller>()
  pollers.set('main', { id: 'main', selector: null, envHost: null, inFlight: false, lastStart: 0, covers: ['local'] })
  const envNames = new Map<string, string>()
  let cli: string | null = null
  let cliError: string | null = null
  const timers: ReturnType<typeof setInterval>[] = []
  let debounce: ReturnType<typeof setTimeout> | null = null
  let lastStatus = ''
  let stopped = false
  /** Orca's UI language: the system's until a panel or the editor says which. */
  let orcaLocale = deps.locale()
  /** The "language" setting: auto (follow Orca), en or zh. */
  let langSetting: unknown = 'auto'
  let locale = pickLocale(langSetting, orcaLocale)
  let S: Strings = strings(locale)
  let statusShown = false
  const relocale = () => {
    const next = pickLocale(langSetting, orcaLocale)
    if (next === locale) return
    locale = next
    S = strings(locale)
    lastStatus = ''
    if (statusShown) void updateStatus()
  }
  const heard = (next: string | undefined) => {
    if (!next || next === orcaLocale) return
    orcaLocale = next
    relocale()
  }
  const readLanguage = async () => {
    try {
      langSetting = await orca.settings.get(LANG_SETTING)
    } catch (e) {
      orca.log(`settings.get failed: ${(e as Error).message}`)
    }
    relocale()
  }
  orca.settings.onDidChange(() => void readLanguage())

  const labelOf = (id: string) => {
    if (id === 'local') return S.thisMac
    const bare = id.replace(/^(runtime|ssh|env):/, '')
    return envNames.get(bare) ?? bare.slice(0, 8)
  }
  const host = (id: string): HostInfo => {
    let h = hosts.get(id)
    if (!h) {
      h = { id, label: labelOf(id), ok: false, lastOkAt: null, error: null, ms: null }
      hosts.set(id, h)
    }
    return h
  }
  host('local')
  const hostList = (): HostInfo[] =>
    [...hosts.values()]
      .map((h) => ({ ...h, label: labelOf(h.id) }))
      .sort((a, b) => Number(a.id !== 'local') - Number(b.id !== 'local') || a.label.localeCompare(b.label))
  const openable = (m: WsMeta) => m.host === 'local'

  const ensureCli = (): string | null => {
    if (cli) return cli
    cli = deps.findCli()
    cliError = cli ? null : S.missingCli
    return cli
  }

  async function refreshEnvironments() {
    const bin = ensureCli()
    if (!bin) return
    try {
      const { json } = await deps.run(bin, ['environment', 'list', '--json'], CLI_TIMEOUT_MS)
      envNames.clear()
      for (const env of parseEnvironments(json)) envNames.set(env.id, env.name)
    } catch (e) {
      orca.log(`environment list failed: ${(e as Error).message}`)
    }
  }

  function markDown(id: string, why: string) {
    const h = host(id)
    const wasOk = h.ok || h.error !== why
    h.ok = false
    h.error = why
    return wasOk
  }

  async function poll(p: Poller) {
    if (p.inFlight || stopped) return
    const bin = ensureCli()
    if (!bin) {
      void updateStatus()
      return
    }
    p.inFlight = true
    p.lastStart = deps.now()
    let changed = false
    try {
      const args = ['worktree', 'ps', '--since', PS_SINCE, '--limit', '500', '--json']
      if (p.selector) args.push('--environment', p.selector)
      const { json, ms } = await deps.run(bin, args, CLI_TIMEOUT_MS)
      // A paired server calls itself `local`; anything else it reaches is out of our scope.
      const answer = parsePs(json, p.envHost ? (id) => (id === 'local' ? p.envHost : null) : (id) => id)
      const now = deps.now()
      p.covers = answer.covered
      for (const id of answer.covered) {
        const rows = answer.observed.filter((o) => o.meta.host === id)
        if (await recorder.observe(id, now, rows)) changed = true
        const h = host(id)
        if (!h.ok) changed = true
        Object.assign(h, { ok: true, error: null, ms, lastOkAt: now })
        // Covered again by the main call: the dedicated poller can go.
        if (p.id === 'main' && pollers.has(id)) pollers.delete(id)
      }
      if (p.id === 'main') {
        for (const o of answer.omitted) {
          const dedicated = pollers.get(o.host)
          if (dedicated && host(o.host).ok) continue
          if (markDown(o.host, S.hostSkipped(labelOf(o.host)))) changed = true
          const selector = o.selector?.match(/--environment\s+(\S+)/)?.[1] ?? null
          if (selector && !dedicated) pollers.set(o.host, { id: o.host, selector, envHost: o.host, inFlight: false, lastStart: 0, covers: [o.host] })
        }
      }
    } catch (e) {
      const err = e as Error
      if (err instanceof CliError && err.kind === 'missing') {
        cli = null
        ensureCli()
      }
      for (const id of p.covers) {
        const label = labelOf(id)
        const why =
          err instanceof CliError && err.kind === 'timeout'
            ? S.hostTimeout(label, S.cliTimeout(err.seconds))
            : S.hostFailed(label, err.message)
        if (markDown(id, why)) changed = true
      }
      orca.log(`poll ${p.id} failed: ${err.message}`)
    } finally {
      p.inFlight = false
    }
    if (changed) notify()
    if (p.id === 'main') void scanUsage()
  }

  async function scanUsage(force = false) {
    const now = deps.now()
    if (!force && now - lastUsageScan < USAGE_MIN_GAP_MS) return
    lastUsageScan = now
    const rows = Object.entries(recorder.meta)
      .filter(([, m]) => m.host === 'local' && now - m.seen < USAGE_ROW_WINDOW_MS)
      .map(([key, m]) => ({ key, path: m.path, agent: m.agent ?? null }))
    try {
      const res = await scanner.scan(now, rows)
      if (!res) return
      tokenKeys = new Set(res.known)
      if (res.bytes > 1_000_000) orca.log(`usage scan read ${(res.bytes / 1e6).toFixed(1)} MB in ${res.ms} ms`)
      if (res.changed) orca.panels.post('timeline.changed', { at: deps.now() })
    } catch (e) {
      orca.log(`usage scan failed: ${(e as Error).message}`)
    }
  }

  async function pollAll() {
    await Promise.all([...pollers.values()].map((p) => poll(p)))
  }

  function notify() {
    orca.panels.post('timeline.changed', { at: deps.now() })
    void updateStatus()
  }

  async function updateStatus() {
    if (flashTimer) return
    const snap = buildNow(deps.now(), recorder.live, recorder.meta, hostList(), cliError, GAP_MS, openable)
    const down = hostList().filter((h) => !h.ok && h.error)
    const text = cliError ? S.statusMissingCli : statusText(snap, S)
    const tone = cliError ? 'danger' : snap.wait ? 'warning' : 'neutral'
    // Problems first, then who is busy; Orca caps the tooltip at 256 characters.
    const lines: string[] = [
      ...(cliError ? [cliError] : []),
      ...down.map((h) => h.error as string),
      ...snap.items.map((i) => `${i.state === 'wait' ? S.lineWaiting : S.lineWorking} · ${clip(i.name, 28)}${i.bot && !i.home ? ` (${clip(i.bot, 14)})` : ''} · ${i.hostLabel}`)
    ]
    const hint = S.statusHint
    let tooltip = ''
    for (const line of lines) {
      const next = tooltip ? `${tooltip}\n${line}` : line
      if (next.length + hint.length + 1 > 250) break
      tooltip = next
    }
    tooltip = tooltip ? `${tooltip}\n${hint}` : hint
    const key = `${text}|${tone}|${tooltip}`
    if (key === lastStatus) return
    lastStatus = key
    try {
      await orca.host.call('statusBar.update', { id: STATUS_ID, text, tone, tooltip, icon: 'activity' })
    } catch (e) {
      orca.log(`statusBar.update failed: ${(e as Error).message}`)
    }
  }

  /** Workspaces Orca lists here, by path (the CLI and the plugin API name them differently). */
  async function localWorkspaces() {
    const { workspaces } = await orca.host.call('workspace.list', {})
    return workspaces.filter((w) => w.hostId === 'local' || w.hostId === null)
  }

  /** This plugin's install key (`local.bot-timeline` for a folder, `<owner>.bot-timeline` from
   *  a catalog or Git): the CLI's `plugin open` needs it. Found by the editor it contributes. */
  let pluginKey: string | null = null
  async function ownKey(bin: string): Promise<string> {
    if (pluginKey) return pluginKey
    const { json } = await deps.run(bin, ['plugin', 'list', '--json'], CLI_TIMEOUT_MS)
    const list = ((json as { result?: { plugins?: unknown[] } })?.result?.plugins ?? []) as {
      pluginKey?: string
      status?: string
      customEditors?: { id?: string; filenames?: string[] }[]
    }[]
    const mine = list.filter((p) => p.customEditors?.some((e) => e.id === 'timeline' && e.filenames?.some((f) => TIMELINE_NAMES.includes(f))))
    const pick = mine.find((p) => p.status === 'running') ?? mine[0]
    if (!pick?.pluginKey) throw new Error('plugin list does not show this plugin')
    pluginKey = pick.pluginKey
    return pluginKey
  }

  /** The folder project Orca made for the timeline file, on this computer. */
  async function folderProject() {
    const { projects } = await orca.host.call('project.list', {})
    return projects.find((p) => p.kind === 'folder' && (p.hostId === 'local' || p.hostId === null) && samePath(p.path, TIMELINE_DIR)) ?? null
  }

  /** Keeps the timeline's folder out of the sidebar, unless hiding it ever broke opening. */
  async function hideFolder() {
    if ((await orca.storage.get(KEY_HIDE)) === 'off') return
    const p = await folderProject()
    if (p && !p.hidden) await orca.host.call('project.setHidden', { projectId: p.id, hidden: true })
  }

  async function openTimeline(): Promise<{ opened: boolean; message: string | null }> {
    const bin = ensureCli()
    if (!bin) return { opened: false, message: S.openFailed(S.missingCli) }
    const file = deps.timelineFile(S.timelineFile)
    const key = await ownKey(bin)
    const args = ['plugin', 'open', key, '--editor', file, '--json']
    try {
      await deps.run(bin, args, CLI_TIMEOUT_MS)
    } catch (e) {
      // Orca may not find a file whose folder project is hidden: show the folder again, stop
      // hiding it, and try once more.
      const p = await folderProject().catch(() => null)
      if (!p?.hidden) throw e
      orca.log(`open failed while the folder was hidden (${(e as Error).message}); showing it again`)
      await orca.host.call('project.setHidden', { projectId: p.id, hidden: false })
      await orca.storage.set(KEY_HIDE, 'off')
      await deps.run(bin, args, CLI_TIMEOUT_MS)
    }
    await hideFolder().catch((e) => orca.log(`hiding the timeline folder failed: ${(e as Error).message}`))
    return { opened: true, message: null }
  }

  /** Runs an open and never fails silently: a problem shows in the status bar for a while. */
  async function openVisibly(): Promise<{ opened: boolean; message: string | null }> {
    let res: { opened: boolean; message: string | null }
    try {
      res = await openTimeline()
    } catch (e) {
      res = { opened: false, message: S.openFailed((e as Error).message) }
    }
    if (!res.opened && res.message) {
      orca.log(`open failed: ${res.message}`)
      void flashStatus(res.message)
    }
    return res
  }

  let flashTimer: ReturnType<typeof setTimeout> | null = null
  async function flashStatus(message: string) {
    if (flashTimer) clearTimeout(flashTimer)
    lastStatus = ''
    try {
      await orca.host.call('statusBar.update', { id: STATUS_ID, text: clip(message, 60), tone: 'warning', tooltip: clip(message, 250), icon: 'activity' })
    } catch (e) {
      orca.log(`statusBar.update failed: ${(e as Error).message}`)
    }
    flashTimer = setTimeout(() => {
      flashTimer = null
      lastStatus = ''
      void updateStatus()
    }, 8_000)
  }

  orca.panels.handle('timeline.get', async ({ from, to, sumFrom, locale: l }) => {
    heard(l)
    const now = deps.now()
    const query = await recorder.query(from, to, now)
    const usage = await book.query(from, to)
    return buildTimeline({ now, from, to, sumFrom, query, meta: recorder.meta, hosts: hostList(), cliError, openable, usage, tokenKeys })
  })

  orca.panels.handle('now.get', async (input) => {
    heard(input?.locale)
    return buildNow(deps.now(), recorder.live, recorder.meta, hostList(), cliError, GAP_MS, openable)
  })

  orca.panels.handle('poll.now', async () => {
    await pollAll()
    return buildNow(deps.now(), recorder.live, recorder.meta, hostList(), cliError, GAP_MS, openable)
  })

  orca.panels.handle('workspace.reveal', async ({ key }) => {
    const m = recorder.meta[key]
    if (!m) return { opened: false, message: S.wsGone }
    if (!openable(m)) return { opened: false, message: S.wsRemote(m.name, labelOf(m.host)) }
    const ws = (await localWorkspaces()).find((w) => w.path === m.path)
    if (!ws) return { opened: false, message: S.wsMissing(m.name) }
    await orca.host.call('workspace.open', { workspaceId: ws.id })
    return { opened: true, message: null }
  })

  orca.panels.handle('timeline.open', () => openVisibly())

  orca.commands.register('open', async () => {
    const res = await openVisibly()
    return res.message ?? S.opened
  })

  orca.events.on('agent.status.changed', () => {
    // This computer's agents report instantly; re-read so the timeline lands on the real edge.
    // The main call also asks connected runtimes, so keep event re-reads at least 5 s apart.
    if (debounce) clearTimeout(debounce)
    const main = pollers.get('main') as Poller
    const wait = Math.max(EVENT_DEBOUNCE_MS, main.lastStart + EVENT_MIN_GAP_MS - deps.now())
    debounce = setTimeout(() => {
      debounce = null
      void poll(main)
    }, wait)
  })

  const start = async () => {
    await readLanguage()
    if ((await orca.storage.get('schema')) !== SCHEMA) {
      for (const k of await orca.storage.keys()) await orca.storage.delete(k)
      await orca.storage.set('schema', SCHEMA)
    }
    if ((await orca.storage.get(KEY_USE_SCHEMA)) !== USE_SCHEMA) {
      // Token data changed shape: drop it and the read positions, so the logs are read again.
      for (const k of await store.keys()) if (k.startsWith(USE_PREFIX) || k === KEY_CURSORS) await store.delete(k)
      await orca.storage.set(KEY_USE_SCHEMA, USE_SCHEMA)
    }
    await recorder.load()
    // Hosts silent since the last run (Orca was closed) end where they were last seen.
    await recorder.sweep(deps.now())
    await recorder.prune(deps.now())
    await scanner.load()
    await refreshEnvironments()
    await pollAll()
    statusShown = true
    await updateStatus()
    await scanUsage(true)
  }
  const ready = start().catch((e) => orca.log(`start failed: ${(e as Error).message}`))

  if (deps.timers) {
    timers.push(
      setInterval(() => void pollAll(), POLL_MS),
      setInterval(async () => {
        try {
          const ended = await recorder.sweep(deps.now())
          if (ended.length) notify()
        } catch (e) {
          orca.log(`sweep failed: ${(e as Error).message}`)
        }
      }, POLL_MS),
      setInterval(() => void refreshEnvironments(), ENV_REFRESH_MS),
      setInterval(() => void recorder.prune(deps.now()).catch((e) => orca.log(`prune failed: ${(e as Error).message}`)), PRUNE_MS)
    )
  }

  stop = () => {
    stopped = true
    for (const t of timers) clearInterval(t)
    if (debounce) clearTimeout(debounce)
  }
  ;(activate as { ready?: Promise<unknown> }).ready = ready
}

function clip(s: string, n: number): string {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s
}

function samePath(a: string, b: string): boolean {
  const norm = (p: string) => p.replace(/[\\/]+$/, '').replace(/^\/private\//, '/')
  return norm(a) === norm(b)
}

export function deactivate() {
  stop?.()
  stop = null
}
