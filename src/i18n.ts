// Interface strings in Chinese and English, picked by Orca's UI language (BCP-47).
// The worker, the sidebar panel and the timeline editor all read from here.

export type Lang = 'zh' | 'en'

export function langOf(locale: string | null | undefined): Lang {
  return /^zh\b/i.test(locale ?? '') ? 'zh' : 'en'
}

/** The plugin's "language" setting: `auto` (the default) follows Orca's language. */
export const LANG_SETTING = 'language'

/** The locale to draw in: the setting when it names a language, else Orca's. */
export function pickLocale(setting: unknown, orcaLocale: string | null | undefined): string {
  if (setting === 'zh') return 'zh-CN'
  if (setting === 'en') return 'en-US'
  return orcaLocale || 'en-US'
}

const zh = {
  appName: 'Bot 时间轴',
  thisMac: '本机',
  unassigned: '未归属',
  // status bar / panel summary
  working: (n: number) => `${n} 在干活`,
  waiting: (n: number) => `${n} 等你`,
  allIdle: 'Bot 都空闲',
  statusMissingCli: 'Bot 时间轴：缺 orca 命令行',
  statusHint: '点一下打开 Bot 时间轴',
  lineWorking: '在干活',
  lineWaiting: '等你',
  // worker errors
  missingCli: '找不到 orca 命令行：在 PATH 里装上 orca，或设置环境变量 ORCA_CLI_COMMAND',
  hostSkipped: (h: string) => `${h} 暂时连不上，这一轮跳过`,
  hostTimeout: (h: string, why: string) => `${h} 暂时连不上（${why}），这一轮跳过`,
  hostFailed: (h: string, why: string) => `${h} 读取失败：${why}`,
  cliTimeout: (s: number) => `超过 ${s} 秒没回应`,
  cliNotJson: '输出不是 JSON',
  cliFailed: '命令失败',
  openFailed: (why: string) => `打不开 Bot 时间轴：${why}`,
  opened: '已打开 Bot 时间轴',
  wsGone: '这个工作区已经不在记录里了。',
  wsRemote: (name: string, host: string) => `「${name}」在 ${host} 上，这个窗口打不开；切到 ${host} 环境再看。`,
  wsMissing: (name: string) => `Orca 里找不到「${name}」，可能已经删掉了。`,
  timelineFile: 'Bot 时间轴',
  // panel
  loading: '读取中…',
  openTimeline: '时间轴',
  openTimelineTip: '打开 Bot 时间轴',
  readFailed: '读不到记录',
  noCli: '缺 orca 命令行',
  nobodyBusy: '没有 bot 在干活',
  nobodyBusyHint: '有 bot 开工或卡住等你时，会列在这里。',
  waitedFor: '等了',
  workedFor: '干了',
  bot: 'bot',
  mainLine: '主线',
  // editor
  prevDay: '前一天（[）',
  nextDay: '后一天（]）',
  pickDate: '选日期',
  backToNow: '回到现在',
  backToToday: '回到今天',
  legendWork: '在干活',
  legendWait: '等批准 / 等人',
  zoomOut: '缩小（−）',
  zoomIn: '放大（+）',
  span: '当前窗口显示的时间跨度',
  zoomHint: '缩放：− / + · ⌥ 滚轮 · 双指捏合',
  hours: (n: number) => `${n} 小时`,
  minutes: (n: number) => `${n} 分钟`,
  today: '今天',
  yesterday: '昨天',
  thatDay: '这一天',
  busyTime: '干活',
  busyTimeTip: '按 bot 去重后的干活时长：bot 和它的 worker 同时在干活只算一次',
  waitTime: '等人',
  newTokens: '新 token',
  newTokensTip: '新算的 token：输入 + 缓存写 + 输出，不含缓存读取。来自本机 Claude / Codex 的会话记录',
  noData: '无数据',
  noDataTip: '读不到这台主机的会话记录',
  updated: (ago: string) => `${ago}更新`,
  hostDown: '连不上',
  firstRead: '等待第一次读取',
  lastReadMs: (ms: number) => `上次读取用了 ${ms} 毫秒`,
  justNow: '刚刚',
  minAgo: (n: number) => `${n} 分钟前`,
  hourAgo: (n: number) => `${n} 小时前`,
  recordingFrom: (t: string) => `${t} 开始记录`,
  notRecorded: '没记录',
  notRecordedTip: 'Orca 没开着或连不上，这段不算空闲',
  quietBots: (n: number) => `${n} 个 bot 没有活动`,
  expand: '展开',
  collapse: '收起',
  workers: (n: number) => `${n} 个 worker`,
  dblOpen: '（双击打开工作区）',
  loadFailed: (why: string) => `读不到记录：${why}`,
  emptyFuture: '这一天还没到',
  emptyFutureHint: '换一天看看。',
  emptyNone: '这一天没有记录',
  emptyNoneHint: '插件开着时才会记录。',
  emptyError: '读不到记录',
  demoNoOpen: '演示数据，不会真的打开工作区',
  cantOpen: (why: string) => `打不开：${why}`,
  // tooltip
  unassignedWorker: (h: string) => `未归属 worker · ${h}`,
  botMain: (bot: string, h: string) => `${bot} 主线 · ${h}`,
  botWorker: (bot: string, h: string) => `${bot} 的 worker · ${h}`,
  openWorkspace: '打开工作区',
  remoteHint: (h: string) => `在 ${h} 上，这个窗口打不开；切到 ${h} 环境再看。`,
  model: '模型',
  modelUnknown: '模型名无数据',
  tokens: 'Token',
  fresh: '新算',
  input: '输入',
  cacheWrite: '缓存写',
  output: '输出',
  cacheRead: '缓存读（不计入）',
  state: '状态',
  start: '开始',
  end: '结束',
  ongoing: '进行中',
  duration: '时长',
  stillRunning: '（还在继续）',
  host: '主机',
  workspace: '工作区',
  blocks: (n: number) => `${n} 段`,
  blocksTip: '这里几段挨得太近，放大能分开看',
  useTitle: (fresh: string, i: string, cw: string, o: string, cr: string) =>
    `新算 ${fresh} token（输入 ${i} · 缓存写 ${cw} · 输出 ${o}）；另有缓存读取 ${cr}，不计入`,
  week: ['周日', '周一', '周二', '周三', '周四', '周五', '周六'],
  dayTitle: (m: number, d: number, wd: string) => `${m}月${d}日 ${wd}`,
  durText: (ms: number) => {
    const m = Math.round(ms / 60_000)
    if (ms <= 0) return '0 分'
    if (m < 1) return '不到 1 分'
    if (m < 60) return `${m} 分`
    const h = Math.floor(m / 60)
    const r = m % 60
    return r ? `${h} 小时 ${r} 分` : `${h} 小时`
  }
}

export type Strings = typeof zh

const en: Strings = {
  appName: 'Bot Timeline',
  thisMac: 'This computer',
  unassigned: 'Unassigned',
  working: (n) => `${n} working`,
  waiting: (n) => `${n} waiting`,
  allIdle: 'All bots idle',
  statusMissingCli: 'Bot Timeline: orca CLI missing',
  statusHint: 'Click to open Bot Timeline',
  lineWorking: 'Working',
  lineWaiting: 'Waiting',
  missingCli: 'Cannot find the orca CLI: put orca on PATH, or set ORCA_CLI_COMMAND',
  hostSkipped: (h) => `${h} is unreachable; skipped this round`,
  hostTimeout: (h, why) => `${h} is unreachable (${why}); skipped this round`,
  hostFailed: (h, why) => `Reading ${h} failed: ${why}`,
  cliTimeout: (s) => `no answer in ${s} s`,
  cliNotJson: 'output is not JSON',
  cliFailed: 'command failed',
  openFailed: (why) => `Cannot open Bot Timeline: ${why}`,
  opened: 'Opened Bot Timeline',
  wsGone: 'This workspace is no longer recorded.',
  wsRemote: (name, host) => `“${name}” is on ${host}; this window cannot open it. Switch to ${host} to look.`,
  wsMissing: (name) => `Orca no longer lists “${name}”; it may have been deleted.`,
  timelineFile: 'Bot Timeline',
  loading: 'Loading…',
  openTimeline: 'Timeline',
  openTimelineTip: 'Open Bot Timeline',
  readFailed: 'Cannot read the records',
  noCli: 'orca CLI missing',
  nobodyBusy: 'No bot is working',
  nobodyBusyHint: 'Bots that are working or waiting on you show up here.',
  waitedFor: 'waiting',
  workedFor: 'working',
  bot: 'bot',
  mainLine: 'Home',
  prevDay: 'Previous day ([)',
  nextDay: 'Next day (])',
  pickDate: 'Pick a date',
  backToNow: 'Now',
  backToToday: 'Today',
  legendWork: 'Working',
  legendWait: 'Waiting on you',
  zoomOut: 'Zoom out (−)',
  zoomIn: 'Zoom in (+)',
  span: 'Time span in view',
  zoomHint: 'Zoom: − / + · ⌥ wheel · pinch',
  hours: (n) => `${n} h`,
  minutes: (n) => `${n} min`,
  today: 'Today',
  yesterday: 'Yesterday',
  thatDay: 'This day',
  busyTime: 'Busy',
  busyTimeTip: 'Busy time per bot, counted once when a bot and its workers work at the same time',
  waitTime: 'Waiting',
  newTokens: 'New tokens',
  newTokensTip: 'New tokens: input + cache write + output, without cache reads. From the Claude / Codex session logs on this computer',
  noData: 'no data',
  noDataTip: 'This host’s session logs cannot be read',
  updated: (ago) => `updated ${ago}`,
  hostDown: 'unreachable',
  firstRead: 'waiting for the first read',
  lastReadMs: (ms) => `last read took ${ms} ms`,
  justNow: 'just now',
  minAgo: (n) => `${n} min ago`,
  hourAgo: (n) => `${n} h ago`,
  recordingFrom: (t) => `recording since ${t}`,
  notRecorded: 'Not recorded',
  notRecordedTip: 'Orca was closed or could not reach the host; not counted as idle',
  quietBots: (n) => `${n} quiet bot${n === 1 ? '' : 's'}`,
  expand: 'Expand',
  collapse: 'Collapse',
  workers: (n) => `${n} worker${n === 1 ? '' : 's'}`,
  dblOpen: ' (double-click to open the workspace)',
  loadFailed: (why) => `Cannot read the records: ${why}`,
  emptyFuture: 'This day has not come yet',
  emptyFutureHint: 'Try another day.',
  emptyNone: 'Nothing recorded this day',
  emptyNoneHint: 'The plugin records only while Orca runs.',
  emptyError: 'Cannot read the records',
  demoNoOpen: 'Demo data: no workspace to open',
  cantOpen: (why) => `Cannot open: ${why}`,
  unassignedWorker: (h) => `Unassigned worker · ${h}`,
  botMain: (bot, h) => `${bot} · main line · ${h}`,
  botWorker: (bot, h) => `Worker of ${bot} · ${h}`,
  openWorkspace: 'Open workspace',
  remoteHint: (h) => `On ${h}; this window cannot open it. Switch to ${h} to look.`,
  model: 'Model',
  modelUnknown: 'model unknown',
  tokens: 'Tokens',
  fresh: 'new',
  input: 'Input',
  cacheWrite: 'Cache write',
  output: 'Output',
  cacheRead: 'Cache read (not counted)',
  state: 'State',
  start: 'Start',
  end: 'End',
  ongoing: 'ongoing',
  duration: 'Duration',
  stillRunning: ' (still running)',
  host: 'Host',
  workspace: 'Workspace',
  blocks: (n) => `${n} blocks`,
  blocksTip: 'These blocks sit too close together; zoom in to see them apart',
  useTitle: (fresh, i, cw, o, cr) => `${fresh} new tokens (input ${i} · cache write ${cw} · output ${o}); plus ${cr} cache reads, not counted`,
  week: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
  dayTitle: (m, d, wd) => `${wd}, ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1]} ${d}`,
  durText: (ms) => {
    const m = Math.round(ms / 60_000)
    if (ms <= 0) return '0 min'
    if (m < 1) return '< 1 min'
    if (m < 60) return `${m} min`
    const h = Math.floor(m / 60)
    const r = m % 60
    return r ? `${h} h ${r} min` : `${h} h`
  }
}

export function strings(locale: string | null | undefined): Strings {
  return langOf(locale) === 'zh' ? zh : en
}
