import type { TokenUse } from '../src/protocol'
import { ICONS } from './icons'

// Model providers: which company's model an agent kind runs, a one-colour mark for each, and
// readable model names. Marks are inline SVG from Lobe Icons (see icons.ts; the plugin has no
// network); they take the text colour, so they follow the theme.

export interface Provider {
  id: string
  label: string
}

const BY_AGENT: Record<string, Provider> = {}
const def = (label: string, id: string, agents: string[]) => {
  for (const a of agents) BY_AGENT[a] = { id, label }
}
def('Anthropic', 'anthropic', ['claude', 'claude-agent-teams', 'openclaude'])
def('OpenAI', 'openai', ['codex'])
def('Google', 'google', ['gemini', 'antigravity'])
def('DeepSeek', 'deepseek', ['dsh', 'reasonix'])
def('xAI', 'xai', ['grok'])
def('Moonshot', 'moonshot', ['kimi'])
def('Qwen', 'qwen', ['qwen-code'])
def('GitHub', 'github', ['copilot'])
def('Cursor', 'cursor', ['cursor'])

/** The provider behind an agent kind; unknown kinds keep their own name. */
export function providerOf(agent: string | null | undefined): Provider | null {
  if (!agent) return null
  return BY_AGENT[agent] ?? { id: agent, label: agent }
}

/** A 24×24 one-colour mark: the provider's own where we have it, else its initial. */
export function providerIcon(p: Provider | null, title = true): string {
  if (!p) return '<span class="pv none" aria-hidden="true"></span>'
  const t = title ? ` title="${p.label}"` : ''
  const inner = ICONS[p.id]
  if (inner) return `<span class="pv"${t}><svg viewBox="0 0 24 24" fill="currentColor" fill-rule="evenodd" aria-hidden="true">${inner}</svg></span>`
  const letter = p.label.slice(0, 1).toUpperCase()
  return `<span class="pv letter"${t}><b>${letter}</b></span>`
}

/** claude-opus-5-5 → Opus 5.5 · claude-sonnet-4-5-20250929 → Sonnet 4.5 · gpt-5.2-codex stays. */
export function modelName(id: string): string {
  const m = id.match(/^claude-(opus|sonnet|haiku|fable)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?(?:\[.*\])?$/i)
  if (m) return `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}${m[3] ? `.${m[3]}` : ''}`
  const old = id.match(/^claude-(\d+)(?:-(\d))?-(opus|sonnet|haiku)/i)
  if (old) return `${old[3][0].toUpperCase()}${old[3].slice(1)} ${old[1]}${old[2] ? `.${old[2]}` : ''}`
  return id
}

/** 820 · 45.2k · 38.1M */
export function tokens(n: number): string {
  if (n < 1000) return String(Math.round(n))
  if (n < 1e6) return `${(n / 1e3).toFixed(n < 1e4 ? 1 : 0)}k`
  if (n < 1e9) return `${(n / 1e6).toFixed(n < 1e7 ? 2 : n < 1e8 ? 1 : 0)}M`
  return `${(n / 1e9).toFixed(2)}B`
}

/** Tokens the model newly processed: input + cache write + output (cache reads left out). */
export function freshTokens(u: TokenUse): number {
  return u.input + u.cacheWrite + u.output
}

export function addUse(a: TokenUse, b: TokenUse): TokenUse {
  return { input: a.input + b.input, cacheWrite: a.cacheWrite + b.cacheWrite, cacheRead: a.cacheRead + b.cacheRead, output: a.output + b.output }
}

/** A one-character stand-in for the mark, for surfaces that can only show text. */
export function providerGlyph(p: Provider): string {
  if (p.id === 'anthropic') return '\u2733\ufe0e'
  if (p.id === 'openai') return '\u058e'
  return p.label.slice(0, 1).toUpperCase()
}
