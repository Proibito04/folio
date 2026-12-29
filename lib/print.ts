import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
const browser = () =>
  [
    process.env.FOLIO_CHROMIUM,
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].find((path) => path && existsSync(/*turbopackIgnore: true*/ path))

/** Print a page of this server with the browser installed on the host. */
async function print(path: string, signal: AbortSignal) {
  signal.throwIfAborted()
  const command = browser()
  if (!command) throw Error('Per creare i PDF serve Chromium sul computer che esegue Folio.')
  // Next.js sets PORT to the one it listens on.
  const url = 'http://127.0.0.1:' + (process.env.PORT || 3177) + path
  // The browser would also print an error page, and call it a success.
  const page = await fetch(url, { signal })
  await page.arrayBuffer()
  if (!page.ok) throw Error('Non riesco a impaginare le lezioni. Riprova.')
  const folder = await mkdtemp(join(tmpdir(), 'folio-pdf-'))
  try {
    const file = join(folder, 'folio.pdf')
    await run(
      command,
      [
        '--headless',
        '--disable-gpu',
        '--no-first-run',
        '--user-data-dir=' + join(folder, 'profile'),
        // Asking the desktop keyring for a cookie key can hang for 25 seconds.
        '--password-store=basic',
        // Lessons stay on this computer, so the browser needs no other address.
        '--disable-background-networking',
        '--disable-component-update',
        '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
        '--no-pdf-header-footer',
        '--generate-pdf-document-outline',
        '--print-to-pdf=' + file,
        url,
      ],
      { signal, timeout: 120_000, killSignal: 'SIGKILL' },
    )
    return await readFile(file)
  } catch (error) {
    if (!signal.aborted) console.error('Could not print', path, error)
    throw Error('Il PDF non è stato creato. Riprova, magari con meno moduli.')
  } finally {
    await rm(folder, { recursive: true, force: true, maxRetries: 5 }).catch(() => {})
  }
}

/** One at a time, because each browser needs a few hundred megabytes. */
let line: Promise<unknown> = Promise.resolve()
export function printPdf(path: string, signal: AbortSignal) {
  const result = line.then(() => print(path, signal))
  line = result.catch(() => {})
  return result
}

/** A download name that every system accepts, as a Content-Disposition header. */
export function attachment(title: string) {
  const name =
    title
      .replace(/[\\/:*?"<>|\p{Cc}]+/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 120) || 'Folio'
  const encoded = encodeURIComponent(name.toWellFormed() + '.pdf').replace(
    /['()]/g,
    (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase(),
  )
  return "attachment; filename*=UTF-8''" + encoded
}
