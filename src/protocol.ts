// What the worker, the sidebar panel and the timeline editor say to each other.
// Plain types plus the `orca` request map, so all three sides share one contract.

/** A recorded stretch: busy (`work`) or waiting on a person (`wait`). Idle is never stored. */
export type Activity = 'work' | 'wait'
/** Tokens by kind. "New" tokens are input + cache write + output; cache reads are cheap re-reads
 *  of context the model already has, so they are shown apart. */
export interface TokenUse {
  input: number
  cacheWrite: number
  cacheRead: number
  output: number
}

/** What one stretch was about. A field is null or missing when nobody can say. */
export interface SegInfo {
  /** Agent kind: claude, codex, … (gives the provider). */
  agent?: string | null
  /** The task or conversation title. */
  title?: string | null
  /** The last thing the agent said while this stretch ran (shortened). */
  said?: string | null
  /** Tokens used during the stretch; null when this host's logs cannot be read. */
  use?: TokenUse | null
  /** Model ids seen in the stretch, most used first; empty when unknown. */
  models?: string[]
}
/** [start ms, end ms, state, what it was about] */
export type Seg = [number, number, Activity, SegInfo?]
export type Span = [number, number]

export interface HostInfo {
  /** `local` or the paired environment id. */
  id: string
  label: string
  /** The last poll answered. */
  ok: boolean
  lastOkAt: number | null
  /** Why the last poll failed, in plain words. */
  error: string | null
  /** How long the last successful poll took. */
  ms: number | null
}

export interface TimelineRow {
  key: string
  name: string
  repo: string | null
  path: string
  segs: Seg[]
  /** Orca can show this workspace in this window (it lives on this Mac). */
  openable: boolean
  /** Agent kind last seen here (claude, codex, …), or null. */
  agent: string | null
  /** Tokens from `sumFrom` (or the window start) to the window end; null when there is no
   *  data (never drawn as 0). */
  use: TokenUse | null
  /** Model ids used in the window, most used first. */
  models: string[]
}

export interface TimelineLane {
  id: string
  bot: string
  host: string
  hostLabel: string
  /** Workers the CLI names no bot for (`bot` is then empty). */
  unassigned: boolean
  /** The bot's own Home workspace. */
  home: TimelineRow | null
  workers: TimelineRow[]
}

export interface Timeline {
  now: number
  from: number
  to: number
  hosts: HostInfo[]
  /** Per host: when the plugin was recording. Everything else is "not recorded". */
  coverage: Record<string, Span[]>
  lanes: TimelineLane[]
  /** Set when the orca CLI cannot be found or run. */
  cliError: string | null
}

export interface NowItem {
  key: string
  name: string
  bot: string | null
  home: boolean
  host: string
  hostLabel: string
  state: Activity
  since: number
  openable: boolean
  agent: string | null
  /** What it is doing: the task title, else its last words (shortened); null when unknown. */
  doing: string | null
}

export interface NowSnapshot {
  now: number
  work: number
  wait: number
  items: NowItem[]
  hosts: HostInfo[]
  cliError: string | null
}

declare module 'orca' {
  interface PluginRequests {
    /** `sumFrom`: where row token totals start (defaults to `from`). */
    /** `locale`: Orca's UI language as the caller sees it; the worker words its own messages
     *  (status bar, host errors) in the last one it heard. */
    'timeline.get': { input: { from: number; to: number; sumFrom?: number; locale?: string }; output: Timeline }
    'now.get': { input: { locale?: string } | undefined; output: NowSnapshot }
    /** Re-reads every host now (rounds already running are not doubled). */
    'poll.now': { output: NowSnapshot }
    'workspace.reveal': { input: { key: string }; output: { opened: boolean; message: string | null } }
    'timeline.open': { output: { opened: boolean; message: string | null } }
  }
  interface PluginPanelEvents {
    'timeline.changed': { at: number }
  }
}
