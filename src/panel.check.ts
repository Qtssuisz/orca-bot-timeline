// `orca plugin check` / `orca plugin shot --scenario` render the sidebar panel once per scenario.
import { defineCheck, hostError } from 'orca/testing'
import type { NowSnapshot } from './protocol'

const now = Date.now()
const hosts = [
  { id: 'local', label: 'This computer', ok: true, lastOkAt: now - 8000, error: null, ms: 250 },
  { id: 'env-1', label: 'build-server', ok: true, lastOkAt: now - 20000, error: null, ms: 420 }
]

const busy: NowSnapshot = {
  now,
  work: 4,
  wait: 1,
  hosts,
  cliError: null,
  items: [
    { key: 'env-1|w1', name: 'Add CSV export', bot: 'Release PM', home: false, host: 'env-1', hostLabel: 'build-server', state: 'wait', since: now - 7 * 60000, openable: false, agent: 'codex', doing: 'Needs approval to run the database migration' },
    { key: 'local|w2', name: 'Fix flaky login test', bot: 'Ops bot', home: false, host: 'local', hostLabel: 'This computer', state: 'work', since: now - 46 * 60000, openable: true, agent: 'claude', doing: 'Reproduce the timeout and fix the retry logic' },
    { key: 'local|h1', name: 'Ops bot', bot: 'Ops bot', home: true, host: 'local', hostLabel: 'This computer', state: 'work', since: now - 3 * 60000, openable: true, agent: 'claude', doing: 'Daily check and dispatch' },
    { key: 'env-1|w3', name: 'Update onboarding copy', bot: 'Release PM', home: false, host: 'env-1', hostLabel: 'build-server', state: 'work', since: now - 21 * 60000, openable: false, agent: 'claude', doing: null },
    { key: 'env-1|u1', name: 'scratch', bot: null, home: false, host: 'env-1', hostLabel: 'build-server', state: 'work', since: now - 2 * 60000, openable: false, agent: 'gemini', doing: 'Trying a new lint rule' }
  ]
}

export default defineCheck({
  worker: {},
  busy: { requests: { 'now.get': () => busy } },
  idle: { requests: { 'now.get': () => ({ ...busy, work: 0, wait: 0, items: [] }) } },
  chinese: { settings: { language: 'zh' }, requests: { 'now.get': () => busy } },
  // The worker cannot answer yet: the last snapshot still shows, not "Loading…".
  cached: {
    persisted: { plugin: { snapshot: busy } },
    requests: {
      'now.get': () => {
        throw hostError('timeout', 'The worker is starting')
      }
    }
  },
  // The worker has not answered yet: the last snapshot shows instead of "Loading…".
  serverDown: {
    requests: {
      'now.get': () => ({
        ...busy,
        wait: 0,
        work: 1,
        items: busy.items.slice(1, 2),
        hosts: [hosts[0], { ...hosts[1], ok: false, error: 'build-server is unreachable (no answer in 20 s); skipped this round' }]
      })
    }
  }
})
