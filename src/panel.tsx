// Right sidebar: who is busy right now and who is waiting on you, grouped by bot. Pressing a row
// shows that workspace (on this computer) or opens the timeline; the worker does both.
import './protocol'
import {
  atom,
  Box,
  Button,
  Callout,
  EmptyState,
  env,
  List,
  ListItem,
  plugin,
  read,
  RelativeTime,
  Row,
  set,
  settings,
  Stack,
  Text,
  type PanelContext
} from 'orca'
import type { NowItem, NowSnapshot } from './protocol'
import { LANG_SETTING, pickLocale, strings, type Strings } from './i18n'
import { providerGlyph, providerOf } from '../editor/providers'

// Keyed so a hot reload keeps them (setup does not run again then). The last snapshot and the
// language setting persist, so the panel draws them at once while the worker starts.
const snapshot = atom<NowSnapshot | null>('snapshot', null, { persist: 'plugin' })
const language = atom<string>('language', 'auto', { persist: 'plugin' })
const failure = atom<string | null>('failure', null)
const notice = atom<string | null>('notice', null)

/** The setting as last read, for code outside a render. */
let langNow = 'auto'
const S = (lang = langNow): Strings => strings(pickLocale(lang, env.locale))

async function readLanguage() {
  try {
    const v = await settings.get(LANG_SETTING)
    langNow = typeof v === 'string' ? v : 'auto'
    set(language, langNow)
  } catch {
    // Without settings:own (an older grant), follow Orca.
  }
}

async function refresh() {
  try {
    set(snapshot, await plugin.request('now.get', { locale: env.locale }))
    set(failure, null)
  } catch (e) {
    set(failure, (e as Error).message)
  }
}

async function reveal(item: NowItem) {
  try {
    const res = item.openable
      ? await plugin.request('workspace.reveal', { key: item.key })
      : await plugin.request('timeline.open')
    set(notice, res.message)
  } catch (e) {
    set(notice, S().cantOpen((e as Error).message))
  }
}

async function openTimeline() {
  try {
    const res = await plugin.request('timeline.open')
    set(notice, res.message)
  } catch (e) {
    set(notice, S().openFailed((e as Error).message))
  }
}

/** Module state resets on every (re)load, so the first render after one asks again. */
let asked = false

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(plugin.on('timeline.changed', () => void refresh()))
  try {
    ctx.subscriptions.push(settings.onDidChange(() => void readLanguage()))
  } catch {
    // As above.
  }
  asked = true
  void readLanguage()
  void refresh()
}

interface Group {
  id: string
  title: string
  items: NowItem[]
  wait: boolean
}

/** One group per bot (and host), waiting ones first; inside, waiting rows first, then oldest. */
function groups(items: NowItem[], s: Strings): Group[] {
  const by = new Map<string, Group>()
  for (const item of items) {
    const id = `${item.host}|${item.bot ?? ''}`
    let g = by.get(id)
    if (!g) {
      const name = item.bot ?? s.unassigned
      g = { id, title: item.host === 'local' ? name : `${name} · ${item.hostLabel}`, items: [], wait: false }
      by.set(id, g)
    }
    g.items.push(item)
    if (item.state === 'wait') g.wait = true
  }
  const order = (a: NowItem, b: NowItem) => Number(b.state === 'wait') - Number(a.state === 'wait') || a.since - b.since
  const out = [...by.values()]
  for (const g of out) g.items.sort(order)
  return out.sort((a, b) => Number(b.wait) - Number(a.wait) || order(a.items[0], b.items[0]))
}

/** Components panels draw no images (Image is not available in Orca 1.4.308), so the provider
 *  shows as one text glyph: ✳ Anthropic, ֎ OpenAI, else the initial. The bot's own line is
 *  "Home": its name already heads the group. */
function titleOf(item: NowItem, s: Strings): string {
  const p = providerOf(item.agent)
  const name = item.home ? s.mainLine : item.name
  return p ? `${providerGlyph(p)}  ${name}` : name
}

/** ListItem stacks its children under the title, so the title and the time are drawn here, in
 *  one row, with the time on the right. */
function Item(props: { item: NowItem; s: Strings }) {
  const { item, s } = props
  const wait = item.state === 'wait'
  return (
    <ListItem current={wait} onPress={() => reveal(item)}>
      <Row justify="between" align="center" gap="sm">
        <Text size="sm" truncate>
          {titleOf(item, s)}
        </Text>
        {/* Orca 1.4.308 drops the whole render when RelativeTime itself gets `muted`; wrap it. */}
        <Text size="xs" tone={wait ? 'warning' : undefined} muted={!wait}>
          <RelativeTime at={item.since} format="duration" />
        </Text>
      </Row>
      {item.doing ? (
        <Text size="xs" muted truncate>
          {item.doing}
        </Text>
      ) : null}
    </ListItem>
  )
}

export default function Panel() {
  if (!asked) {
    asked = true
    queueMicrotask(() => void refresh())
  }
  langNow = read(language)
  const s = S(langNow)
  const snap = read(snapshot)
  const error = read(failure)
  const note = read(notice)
  const down = snap?.hosts.filter((h) => !h.ok && h.error) ?? []

  return (
    <Stack gap="md">
      <Row justify="between" align="center">
        <Text weight="semibold">{snap ? summary(snap, s) : s.loading}</Text>
        <Button size="xs" variant="ghost" icon="bar-chart-3" tooltip={s.openTimelineTip} onPress={openTimeline}>
          {s.openTimeline}
        </Button>
      </Row>
      {error ? (
        <Callout tone="danger" title={s.readFailed}>
          {error}
        </Callout>
      ) : null}
      {snap?.cliError ? (
        <Callout tone="danger" title={s.noCli}>
          {snap.cliError}
        </Callout>
      ) : null}
      {down.map((h) => (
        <Callout key={h.id} tone="warning">
          {h.error}
        </Callout>
      ))}
      {note ? (
        <Text size="xs" muted>
          {note}
        </Text>
      ) : null}
      {groups(snap?.items ?? [], s).map((g) => (
        <Stack key={g.id} gap="xs">
          <Text size="xs" weight="medium" muted truncate>
            {g.title}
          </Text>
          <List label={g.title}>
            {g.items.map((item) => (
              <Item key={item.key} item={item} s={s} />
            ))}
          </List>
        </Stack>
      ))}
      {snap && !snap.items.length ? (
        <Box paddingY="lg">
          <EmptyState icon="activity" title={s.nobodyBusy} description={s.nobodyBusyHint} />
        </Box>
      ) : null}
    </Stack>
  )
}

function summary(snap: NowSnapshot, s: Strings): string {
  if (!snap.work && !snap.wait) return s.allIdle
  return [snap.wait ? s.waiting(snap.wait) : '', snap.work ? s.working(snap.work) : ''].filter(Boolean).join(' · ')
}
