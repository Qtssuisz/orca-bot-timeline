import { deflateSync, inflateSync } from 'node:zlib'
import type { Store } from './model'

// Orca limits each JSON value to 256 KiB. Keep small values in their original
// form. Compress busy days and large log cursors, splitting even incompressible
// data into bounded ASCII strings. No schema reset: old records load as-is.
const PART = 192 * 1024
const PREFIX = 'part:'
interface Packed { format: 'zlib-v1'; body: string; extra: number; slot: number }

function packed(v: unknown): v is Packed {
  return (v as Packed | null)?.format === 'zlib-v1'
}

export function packedStore(raw: Store): Store {
  const part = (k: string, slot: number, i: number) => `${PREFIX}${k}:${slot}:${i}`
  async function discard(k: string, old: unknown) {
    if (packed(old)) for (let i = 1; i <= old.extra; i++) await raw.delete(part(k, old.slot, i))
  }
  return {
    keys: async () => (await raw.keys()).filter(k => !k.startsWith(PREFIX)),
    async get(k) {
      const v = await raw.get(k)
      if (!packed(v)) return v
      let body = v.body
      for (let i = 1; i <= v.extra; i++) {
        const tail = await raw.get(part(k, v.slot, i))
        if (typeof tail !== 'string') throw new Error(`Missing storage part ${i} for ${k}`)
        body += tail
      }
      return JSON.parse(inflateSync(Buffer.from(body, 'base64')).toString('utf8'))
    },
    async set(k, v) {
      const json = JSON.stringify(v)
      const old = await raw.get(k)
      // UTF-8 uses at most three bytes per UTF-16 code unit.
      if (json.length < PART / 3) {
        await raw.set(k, v)
      } else {
        const body = deflateSync(json, { level: 2 }).toString('base64')
        // The recorder serializes writes. Publish the new head only after all
        // new parts are durable, leaving the previous generation readable.
        const slot = packed(old) ? 1 - old.slot : 0
        const head: Packed = { format: 'zlib-v1', body: body.slice(0, PART), slot, extra: 0 }
        try {
          for (let pos = PART; pos < body.length; pos += PART) {
            await raw.set(part(k, slot, ++head.extra), body.slice(pos, pos + PART))
          }
          await raw.set(k, head)
        } catch (err) {
          await discard(k, head)
          throw err
        }
      }
      await discard(k, old)
    },
    async delete(k) {
      const old = await raw.get(k)
      await raw.delete(k)
      await discard(k, old)
    }
  }
}
