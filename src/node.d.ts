// The few Node built-ins the worker uses, so `tsc -p .` checks without @types/node installed.
declare namespace NodeJS {
  type ProcessEnv = Record<string, string | undefined>
  interface ErrnoException extends Error {
    code?: string
  }
}
declare const process: { env: NodeJS.ProcessEnv }
declare module 'node:child_process' {
  export function execFile(
    file: string,
    args: string[],
    options: { timeout?: number; maxBuffer?: number; killSignal?: string },
    callback: (error: (Error & { code?: string | number; killed?: boolean }) | null, stdout: string, stderr: string) => void
  ): unknown
}
interface NodeBuffer extends Uint8Array {
  toString(encoding?: 'utf8' | 'base64', start?: number, end?: number): string
  lastIndexOf(value: number, byteOffset?: number): number
}
declare const Buffer: { alloc(size: number): NodeBuffer; from(value: string, encoding: 'base64'): NodeBuffer }
declare module 'node:zlib' {
  export function deflateSync(value: string, options: { level: number }): NodeBuffer
  export function inflateSync(value: NodeBuffer): NodeBuffer
}
declare module 'node:fs' {
  export const constants: { X_OK: number }
  export function accessSync(path: string, mode?: number): void
  export function existsSync(path: string): boolean
  export function readdirSync(path: string): string[]
  export function statSync(path: string): { size: number; mtimeMs: number; isDirectory(): boolean }
  export function openSync(path: string, flags: string): number
  export function readSync(fd: number, buffer: Uint8Array, offset: number, length: number, position: number): number
  export function closeSync(fd: number): void
  export function mkdirSync(path: string, options?: { recursive?: boolean }): void
  export function writeFileSync(path: string, data: string): void
}
declare module 'node:os' {
  export function homedir(): string
}
declare module 'node:path' {
  export const delimiter: string
  export function join(...parts: string[]): string
}
