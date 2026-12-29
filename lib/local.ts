import { mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

export const dir = resolve(/*turbopackIgnore: true*/ process.env.FOLIO_DATA || '.data')
mkdirSync(dir, { recursive: true, mode: 0o700 })

const globalDb = globalThis as typeof globalThis & { folioDb?: DatabaseSync }
export function database() {
  if (!globalDb.folioDb) {
    const db = new DatabaseSync(join(dir, 'folio.sqlite'))
    db.exec(`PRAGMA journal_mode=WAL;
      PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS state (id INTEGER PRIMARY KEY, rev INTEGER NOT NULL, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS files (id TEXT PRIMARY KEY, data BLOB NOT NULL);
      CREATE TABLE IF NOT EXISTS paths (book TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS contents (part TEXT PRIMARY KEY, book TEXT NOT NULL, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS images (source TEXT, page INTEGER, data BLOB NOT NULL, PRIMARY KEY (source, page));`)
    globalDb.folioDb = db
  }
  return globalDb.folioDb
}
type Incoming = { method: string; headers: Pick<Headers, 'get'> }
export function loopback(req: Pick<Incoming, 'headers'>) {
  return /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.get('host') || '')
}
export function local(req: Incoming) {
  const host = req.headers.get('host')
  if (!host) return false
  const expected = loopback(req) ? 'http://' + host : 'https://' + host
  // Only the private reverse proxy can serve the explicitly configured HTTPS origin.
  if (
    !loopback(req) &&
    (process.env.FOLIO_ORIGIN !== expected || req.headers.get('x-forwarded-proto') !== 'https')
  ) {
    return false
  }
  const origin = req.headers.get('origin')
  return (
    (!origin || origin === expected) &&
    !['cross-site', 'same-site'].includes(req.headers.get('sec-fetch-site') ?? '') &&
    (req.method === 'GET' || !!origin)
  )
}
export function fail(error: string, status = 400) {
  return Response.json({ error }, { status })
}
