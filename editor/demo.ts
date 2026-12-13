// Made-up data for screenshots and design review. A `.bottimeline` file whose text is
// {"demo":"many"} (or "few", "empty") draws this instead of what the worker recorded.
import type { Strings } from '../src/i18n'
import type { Activity, Seg, Span, Timeline, TimelineLane, TimelineRow, TokenUse } from '../src/protocol'
import { startOfDay } from './format'

export type DemoKind = 'many' | 'few' | 'empty'

function rng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

const H = 3_600_000
const M = 60_000

function segsFor(rand: () => number, from: number, to: number, density: number): Seg[] {
  const out: Seg[] = []
  let t = from + rand() * 2 * H
  while (t < to) {
    // Mostly real stretches of work, with bursts of very short ones (an agent poked many times).
    const burst = rand() < 0.18
    const len = (burst ? 1 + rand() * 2 : 8 + rand() * 70) * M * density
    const end = Math.min(t + len, to)
    out.push([t, end, 'work'])
    if (rand() < 0.28 && end < to) {
      const w = Math.min(end + (3 + rand() * 25) * M, to)
      out.push([end, w, 'wait'])
      t = w
    } else t = end
    t += burst ? (1 + rand() * 3) * M : ((10 + rand() * 110) * M) / density
  }
  return out
}

const SAID = [
  'All tests pass; opening the pull request next.',
  'Running the reproduction script first to see which step times out.',
  'This step needs your approval: it changes the staging firewall rules.',
  'Screenshots are in; writing up the report.',
  'Only one 502 in the logs, likely upstream noise. Checking once more.'
]

/** Fills in what each stretch was about, and token use where this Mac could read it. */
function annotate(r: TimelineRow, agent: string, local: boolean, rand: () => number, title: string): TimelineRow {
  r.agent = agent
  const model = agent === 'codex' ? 'gpt-5.2-codex' : rand() < 0.85 ? 'claude-opus-5-5' : 'claude-sonnet-5-5'
  const total: TokenUse = { input: 0, cacheWrite: 0, cacheRead: 0, output: 0 }
  for (const seg of r.segs) {
    const mins = (seg[1] - seg[0]) / M
    const work = seg[2] === 'work' && local
    // Shaped like real Claude Code use: mostly cache reads, a little new input and output.
    const use: TokenUse = work
      ? {
          input: Math.round(mins * (40 + rand() * 200)),
          cacheWrite: Math.round(mins * (2_000 + rand() * 9_000)),
          cacheRead: Math.round(mins * (90_000 + rand() * 260_000)),
          output: Math.round(mins * (600 + rand() * 2_400))
        }
      : { input: 0, cacheWrite: 0, cacheRead: 0, output: 0 }
    for (const k of ['input', 'cacheWrite', 'cacheRead', 'output'] as const) total[k] += use[k]
    seg[3] = {
      agent,
      title,
      said: SAID[Math.floor(rand() * SAID.length)],
      use: local ? use : null,
      models: local ? [model] : []
    }
  }
  r.use = local ? total : null
  r.models = local && r.segs.length ? [model] : []
  return r
}

function row(key: string, name: string, repo: string | null, segs: Seg[], openable = true): TimelineRow {
  return { key, name, repo, path: `~/orca/workspaces/${repo ?? 'bots'}/${name}`, segs, openable, agent: null, use: null, models: [] }
}

export function demoTimeline(kind: DemoKind, now: number, day: number, S: Strings): Timeline {
  const from = startOfDay(day)
  const to = from + 24 * H
  const end = Math.min(to, now)
  const hosts = [
    { id: 'local', label: S.thisMac, ok: true, lastOkAt: now - 12_000, error: null, ms: 260 },
    { id: 'env-1', label: 'build-server', ok: kind !== 'few', lastOkAt: now - 40_000, error: kind === 'few' ? S.hostTimeout('build-server', S.cliTimeout(20)) : null, ms: 430 }
  ]
  if (kind === 'empty') {
    return { now, from, to, hosts, coverage: {}, lanes: [], cliError: null }
  }
  // The plugin started recording this morning; Orca was closed over lunch.
  const coverage: Record<string, Span[]> = {
    local: [[from + 8.75 * H, from + 12.2 * H], [from + 13.1 * H, end]],
    'env-1': kind === 'few' ? [[from + 8.75 * H, end - 25 * M]] : [[from + 8.75 * H, from + 15.4 * H], [from + 15.6 * H, end]]
  }
  const clip = (segs: Seg[], spans: Span[]) =>
    segs.flatMap(([s, e, st]) =>
      spans.flatMap(([a, b]) => (Math.max(s, a) < Math.min(e, b) ? [[Math.max(s, a), Math.min(e, b), st] as Seg] : []))
    )
  const rand = rng(kind === 'many' ? 7 : 3)
  const bots: { bot: string; host: string; label: string; repo: string; workers: string[] }[] =
    kind === 'many'
      ? [
          { bot: 'Ops bot', host: 'local', label: S.thisMac, repo: 'infra', workers: ['Fix flaky login test', 'Rotate staging certificates', 'Investigate slow CI cache'] },
          { bot: 'QA bot', host: 'local', label: S.thisMac, repo: 'web-app', workers: ['Regression pass: checkout', 'Screenshot diff for onboarding'] },
          { bot: 'Docs bot', host: 'local', label: S.thisMac, repo: 'docs', workers: [] },
          { bot: 'Research bot', host: 'local', label: S.thisMac, repo: 'notes', workers: [] },
          { bot: 'Release PM', host: 'env-1', label: 'build-server', repo: 'api', workers: ['Add CSV export', 'Paginate audit log', 'Rate-limit login', 'Update onboarding copy', 'Retry webhook delivery'] },
          { bot: 'Data bot', host: 'env-1', label: 'build-server', repo: 'pipelines', workers: ['Backfill March events', 'Dedupe user table'] }
        ]
      : [
          { bot: 'Ops bot', host: 'local', label: S.thisMac, repo: 'infra', workers: ['Fix flaky login test'] },
          { bot: 'Release PM', host: 'env-1', label: 'build-server', repo: 'api', workers: ['Add CSV export', 'Paginate audit log'] }
        ]
  const lanes: TimelineLane[] = bots.map((b, i) => {
    const spans = coverage[b.host]
    const homeSegs = clip(segsFor(rand, from + 6 * H, end, 1), spans)
    const workers = b.workers
      .map((w, j) => row(`${b.host}|w${i}-${j}`, w, b.repo, clip(segsFor(rand, from + (7 + rand() * 6) * H, end, 0.7), spans), b.host === 'local'))
      .filter((r) => r.segs.length)
    return {
      id: `${b.host}|${b.bot}`,
      bot: b.bot,
      host: b.host,
      hostLabel: b.label,
      unassigned: false,
      home: row(`${b.host}|home${i}`, b.bot, null, b.bot === 'Docs bot' || b.bot === 'Research bot' ? [] : homeSegs, b.host === 'local'),
      workers
    }
  })
  if (kind === 'many') {
    lanes.push({
      id: 'env-1|',
      bot: '',
      host: 'env-1',
      hostLabel: 'build-server',
      unassigned: true,
      home: null,
      workers: [row('env-1|u1', 'scratch', 'scratch', clip(segsFor(rand, from + 9 * H, end, 0.5), coverage['env-1']), false)]
    })
  }
  // Something is running and something waits right now.
  const open = (r: TimelineRow | null | undefined, st: Activity, mins: number) => {
    if (!r) return
    r.segs = r.segs.filter((s) => s[1] < now - (mins + 2) * M)
    r.segs.push([now - mins * M, now, st])
  }
  if (end === now) {
    open(lanes[0].workers[0], 'work', 46)
    open(lanes[0].home, 'work', 3)
    if (kind === 'many') open(lanes[lanes.length - 2].workers[0], 'wait', 7)
    if (kind === 'many') open(lanes[4].workers[1], 'work', 21)
    if (kind === 'many') open(lanes[1].workers[0], 'wait', 4)
  }
  // Agents: Claude here; the paired server mixes in Codex and Gemini. Only this computer's logs
  // give tokens.
  for (const lane of lanes) {
    const local = lane.host === 'local'
    const rows = [...(lane.home ? [lane.home] : []), ...lane.workers]
    rows.forEach((r, j) => {
      const agent = !local && lane.bot === 'Data bot' ? 'codex' : !local && j % 3 === 2 ? 'gemini' : lane.bot === 'QA bot' && j === 2 ? 'codex' : 'claude'
      annotate(r, agent, local, rand, r === lane.home ? `${lane.bot}: daily check and dispatch` : `${r.name}: implement, self-test, open a PR`)
    })
  }
  return { now, from, to, hosts, coverage, lanes, cliError: null }
}
