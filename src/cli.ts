// Runs the `orca` CLI from the worker. The plugin API only sees this Mac's own runtime, while the
// CLI also reaches paired environments (other Orca servers) and names the bot each workspace belongs to.
import { execFile } from 'node:child_process'
import { accessSync, constants } from 'node:fs'
import { delimiter, join } from 'node:path'

const APP_BIN = '/Applications/Orca.app/Contents/Resources/bin/orca'

function executable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK)
    return true
  } catch {
    return false
  }
}

/** ORCA_CLI_COMMAND, then PATH, then the app bundle. Null when none is there. */
export function findOrcaCli(env: NodeJS.ProcessEnv = process.env): string | null {
  const fromEnv = env.ORCA_CLI_COMMAND?.trim()
  if (fromEnv && executable(fromEnv)) return fromEnv
  for (const dir of (env.PATH ?? '').split(delimiter)) {
    if (!dir) continue
    const candidate = join(dir, 'orca')
    if (executable(candidate)) return candidate
  }
  return executable(APP_BIN) ? APP_BIN : null
}

export interface CliResult {
  json: unknown
  ms: number
}

export class CliError extends Error {
  constructor(
    message: string,
    readonly kind: 'timeout' | 'failed' | 'missing',
    /** For a timeout: how long it waited. */
    readonly seconds = 0
  ) {
    super(message)
  }
}

/** Runs `orca <args>` and parses its stdout as JSON. Rejects with a CliError. */
export function runOrcaJson(bin: string, args: string[], timeoutMs: number): Promise<CliResult> {
  const started = Date.now()
  return new Promise((resolve, reject) => {
    execFile(bin, args, { timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024, killSignal: 'SIGKILL' }, (err, stdout) => {
      const ms = Date.now() - started
      if (err && (err as NodeJS.ErrnoException & { killed?: boolean }).killed) {
        reject(new CliError(`no answer in ${Math.round(timeoutMs / 1000)} s`, 'timeout', Math.round(timeoutMs / 1000)))
        return
      }
      // A failing command still prints a JSON error with --json; prefer its message.
      let json: unknown
      try {
        json = JSON.parse(String(stdout))
      } catch {
        const why = err ? String((err as Error).message).split('\n')[0] : 'output is not JSON'
        reject(new CliError(why, (err as NodeJS.ErrnoException | null)?.code === 'ENOENT' ? 'missing' : 'failed'))
        return
      }
      const doc = json as { ok?: boolean; error?: { message?: string } }
      if (doc?.ok === false) {
        reject(new CliError(doc.error?.message?.split('\n')[0] || 'command failed', 'failed'))
        return
      }
      resolve({ json, ms })
    })
  })
}

export interface Environment {
  id: string
  name: string
}

export function parseEnvironments(json: unknown): Environment[] {
  const list = (json as { result?: { environments?: { id?: string; name?: string }[] } })?.result?.environments
  if (!Array.isArray(list)) return []
  return list
    .filter((e): e is { id: string; name?: string } => typeof e?.id === 'string')
    .map((e) => ({ id: e.id, name: e.name || e.id.slice(0, 8) }))
}
