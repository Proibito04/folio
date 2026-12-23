import { defineConfig } from '@playwright/test'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
const baseURL = 'http://127.0.0.1:3178'
export default defineConfig({
  testDir: 'tests',
  testMatch: '**/*.spec.ts',
  // One worker for each file: every spec file has its own server and database.
  workers: 2,
  use: {
    channel: 'chromium',
    baseURL,
    launchOptions: { executablePath: existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined },
  },
  webServer: [
    {
      command: 'npx next start -H 127.0.0.1 -p 3178',
      env: { FOLIO_DATA: join(tmpdir(), 'folio-e2e-' + process.pid) },
      url: baseURL,
    },
    {
      // The study path needs a model. This server answers with a local stand-in.
      command: 'npx next start -H 127.0.0.1 -p 3179',
      env: {
        FOLIO_DATA: join(tmpdir(), 'folio-e2e-path-' + process.pid),
        FOLIO_FAKE_OPENAI: '1',
        NODE_OPTIONS: '--import ' + pathToFileURL('tests/fake-openai.mjs').href,
      },
      url: 'http://127.0.0.1:3179',
    },
  ],
})
