import { chromium, defineConfig } from '@playwright/test'
import { existsSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
const baseURL = 'http://127.0.0.1:3178'
const system = existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined
export default defineConfig({
  testDir: 'tests',
  testMatch: '**/*.spec.ts',
  // One worker for each file: every spec file has its own server and database.
  workers: 4,
  use: {
    channel: 'chromium',
    baseURL,
    launchOptions: { executablePath: system },
  },
  webServer: [
    {
      command: 'npx next start -H 127.0.0.1 -p 3178',
      env: { FOLIO_DATA: mkdtempSync(join(tmpdir(), 'folio-e2e-')) },
      url: baseURL,
    },
    ...[3179, 3181, 3182, 3183, 3184, 3185].map((port) => ({
      // The study path needs a model. This server answers with a local stand-in.
      command: 'npx next start -H 127.0.0.1 -p ' + port,
      env: {
        FOLIO_DATA: mkdtempSync(join(tmpdir(), 'folio-e2e-path-' + port + '-')),
        FOLIO_FAKE_OPENAI: '1',
        FOLIO_CHROMIUM: system ?? chromium.executablePath(),
        NODE_OPTIONS: '--import ' + pathToFileURL('tests/fake-openai.mjs').href,
      },
      url: 'http://127.0.0.1:' + port,
    })),
  ],
})
