import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createHmac, randomUUID } from 'node:crypto'
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test, type TestContext } from 'node:test'

const secret = 'test-secret-'.repeat(4)
const sha = 'a'.repeat(40)
const push = {
  ref: 'refs/heads/main',
  after: sha,
  deleted: false,
  repository: { id: 42, full_name: 'owner/folio' },
}

function folder(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'folio-autodeploy-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

async function receiver(t: TestContext, dir = folder(t)) {
  writeFileSync(join(dir, 'webhook.secret'), secret)
  const child = spawn(process.execPath, ['deploy/webhook.mjs'], {
    env: {
      NODE_ENV: 'test',
      CREDENTIALS_DIRECTORY: dir,
      STATE_DIRECTORY: dir,
      FOLIO_REPO: 'owner/folio',
      FOLIO_REPO_ID: '42',
      FOLIO_WEBHOOK_PORT: '0',
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  const stop = () => child.kill()
  t.after(stop)
  const url = await new Promise<string>((done, fail) => {
    child.stdout.on('data', (text) => {
      const port = /Listening on 127\.0\.0\.1:(\d+)/.exec(String(text))?.[1]
      if (port) done('http://127.0.0.1:' + port)
    })
    child.on('exit', () => fail(new Error('The receiver stopped.')))
  })
  const pending = join(dir, 'pending')
  return {
    dir,
    url,
    stop,
    queued: () => existsSync(pending),
    clear: () => rmSync(pending),
    async send(payload: unknown, headers: Record<string, string> = {}, key = secret) {
      const body = JSON.stringify(payload)
      const response = await fetch(url, {
        method: 'POST',
        body,
        headers: {
          'content-type': 'application/json',
          'x-github-event': 'push',
          'x-github-delivery': randomUUID(),
          'x-hub-signature-256': 'sha256=' + createHmac('sha256', key).update(body).digest('hex'),
          ...headers,
        },
      })
      return response.status
    },
  }
}

test('a signed push to main queues a deployment', async (t) => {
  const hook = await receiver(t)
  assert.equal(await hook.send(push), 202)
  assert.ok(hook.queued())
})

test('invalid, missing and malformed signatures are refused', async (t) => {
  const hook = await receiver(t)
  assert.equal(await hook.send(push, {}, 'another-secret'), 401)
  for (const signature of ['', 'sha256=', 'sha256=' + 'z'.repeat(64), 'sha1=' + 'a'.repeat(40)]) {
    assert.equal(await hook.send(push, { 'x-hub-signature-256': signature }), 401, signature)
  }
  // A valid signature for another body.
  const other = createHmac('sha256', secret).update('{}').digest('hex')
  assert.equal(await hook.send(push, { 'x-hub-signature-256': 'sha256=' + other }), 401)
  assert.ok(!hook.queued())
})

test('only pushes to main of the configured repository count', async (t) => {
  const hook = await receiver(t)
  assert.equal(await hook.send({ ...push, ref: 'refs/heads/feature' }), 200)
  assert.equal(await hook.send({ ...push, ref: 'refs/tags/main' }), 200)
  assert.equal(await hook.send({ ...push, deleted: true, after: '0'.repeat(40) }), 200)
  assert.equal(await hook.send(push, { 'x-github-event': 'ping' }), 200)
  assert.equal(await hook.send(push, { 'x-github-event': 'release' }), 200)
  assert.equal(await hook.send({ ...push, repository: { id: 43, full_name: 'owner/folio' } }), 403)
  assert.equal(await hook.send({ ...push, repository: { id: 42, full_name: 'other/folio' } }), 403)
  assert.equal(await hook.send({ ...push, after: 'main; reboot' }), 400)
  assert.equal(await hook.send(push, { 'content-type': 'text/plain' }), 415)
  assert.equal((await fetch(hook.url)).status, 405)
  assert.equal((await fetch(hook.url + '/other')).status, 404)
  assert.ok(!hook.queued())
})

test('duplicate deliveries are ignored, also under a new id and after a restart', async (t) => {
  const first = await receiver(t)
  const id = { 'x-github-delivery': randomUUID() }
  assert.equal(await first.send(push, id), 202)
  first.clear()
  assert.equal(await first.send(push, id), 200)
  assert.equal(await first.send(push), 200)
  assert.equal(await first.send({ ...push, after: 'b'.repeat(40) }, id), 200)
  assert.ok(!first.queued())
  first.stop()

  const second = await receiver(t, first.dir)
  assert.equal(await second.send(push), 200)
  assert.ok(!second.queued())
  assert.equal(await second.send({ ...push, after: 'c'.repeat(40) }), 202)
  assert.ok(second.queued())
})

test('oversized bodies are refused', async (t) => {
  const hook = await receiver(t)
  // The server may close the connection before it has read everything.
  const status = await hook.send({ ...push, padding: 'x'.repeat(6 * 1024 * 1024) }).catch(() => 413)
  assert.equal(status, 413)
  assert.ok(!hook.queued())
})

/**
 * A checkout with a real remote, database and build.sh. npm, next and systemctl
 * are small stand-ins. A build copies app/page, and "BROKEN" makes
 * it fail.
 */
async function host(t: TestContext) {
  const dir = folder(t)
  const [origin, dev, live, state, bin] = ['origin', 'dev', 'live', 'state', 'bin'].map((d) => join(dir, d))
  mkdirSync(state)
  mkdirSync(bin)
  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
  const script = (name: string, text: string) => {
    writeFileSync(join(bin, name), text)
    chmodSync(join(bin, name), 0o755)
  }
  git(dir, 'init', '--quiet', '--bare', '--initial-branch=main', origin)
  git(dir, 'clone', '--quiet', origin, dev)
  git(dev, 'checkout', '--quiet', '-B', 'main')
  for (const path of ['app', 'components', 'lib', 'scripts', 'deploy']) mkdirSync(join(dev, path))
  for (const path of ['components/a', 'lib/a', 'next.config.ts', 'tsconfig.json', 'package-lock.json']) {
    writeFileSync(join(dev, path), '')
  }
  cpSync('deploy/build.sh', join(dev, 'deploy/build.sh'))
  writeFileSync(join(dev, 'package.json'), '{}')
  writeFileSync(join(dev, 'scripts/worker.mjs'), '')
  writeFileSync(join(dev, '.gitignore'), 'node_modules\n.next\n.next.previous\n.deploy/\n.data/\n')
  const commit = (files: Record<string, string>) => {
    for (const [name, text] of Object.entries(files)) writeFileSync(join(dev, name), text)
    git(dev, 'add', '--all')
    git(dev, 'commit', '--quiet', '-m', 'Change')
    git(dev, 'push', '--quiet', 'origin', 'main')
    return git(dev, 'rev-parse', 'HEAD')
  }
  const first = commit({ 'app/page': 'one' })
  git(dir, 'clone', '--quiet', origin, live)

  const next = `const fs = require('fs')
    const page = fs.readFileSync('app/page', 'utf8')
    if (page === 'BROKEN' || (page === 'BROKEN_LIVE' && !process.cwd().endsWith('stage'))) process.exit(1)
    fs.mkdirSync('.next', { recursive: true })
    fs.writeFileSync('.next/page', page)
    fs.writeFileSync('.next/BUILD_ID', page)`
  script(
    'npm',
    `#!/bin/sh\nmkdir -p node_modules/next/dist/bin\ncp package-lock.json node_modules/version\ncat > node_modules/next/dist/bin/next <<'END'\n${next}\nEND\n`,
  )
  const restarts = join(dir, 'restarts')
  script(
    'systemctl',
    `#!/bin/sh\necho "$@" >> '${restarts}'\nexec sh '${live}/deploy/build.sh' '${process.execPath}'\n`,
  )

  mkdirSync(join(live, '.data'))
  const db = new DatabaseSync(join(live, '.data/folio.sqlite'))
  t.after(() => db.close())
  db.exec("PRAGMA journal_mode=WAL; CREATE TABLE notes (text); INSERT INTO notes VALUES ('kept')")

  // Healthy unless the running build says otherwise.
  const served = () => readFileSync(join(live, '.next/page'), 'utf8')
  const server = createServer((_, res) => {
    res.statusCode = served().includes('CRASH') ? 500 : 200
    res.end('{"rev":1}')
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  t.after(() => server.close())

  const deploy = () =>
    new Promise<{ code: number | null; output: string }>((done) => {
      const child = spawn(process.execPath, [resolve('deploy/autodeploy.mjs')], {
        env: {
          NODE_ENV: 'test',
          PATH: bin + ':' + process.env.PATH,
          FOLIO_PROJECT: live,
          FOLIO_REMOTE: origin,
          FOLIO_HEALTH: 'http://127.0.0.1:' + (server.address() as AddressInfo).port,
          FOLIO_HEALTH_SECONDS: '2',
          STATE_DIRECTORY: state,
        },
      })
      let output = ''
      child.stdout.on('data', (text) => (output += text))
      child.stderr.on('data', (text) => (output += text))
      child.on('close', (code) => done({ code, output }))
    })
  const result = await deploy()
  assert.equal(result.code, 0, result.output)
  assert.equal(served(), 'one')
  return {
    dev,
    live,
    state,
    first,
    git,
    commit,
    deploy,
    served,
    head: () => git(live, 'rev-parse', 'HEAD'),
    restarts: () => readFileSync(restarts, 'utf8').trim().split('\n').length,
    modules: () => readFileSync(join(live, 'node_modules/version'), 'utf8'),
    notes: () =>
      db
        .prepare('SELECT text FROM notes')
        .all()
        .map((row) => row.text),
  }
}

test('a deployment fast-forwards main, restarts once and backs up the database', async (t) => {
  const h = await host(t)
  const target = h.commit({ 'app/page': 'two', 'package-lock.json': 'new' })
  const { code, output } = await h.deploy()
  assert.equal(code, 0, output)
  assert.equal(h.head(), target)
  assert.equal(h.served(), 'two')
  assert.equal(h.modules(), 'new')
  assert.equal(h.restarts(), 2)
  assert.deepEqual(h.notes(), ['kept'])
  const copies = readdirSync(join(h.state, 'backups'))
  assert.equal(copies.length, 2)
  const copy = new DatabaseSync(join(h.state, 'backups', copies[1]), { readOnly: true })
  assert.equal(copy.prepare('SELECT text FROM notes').get()?.text, 'kept')
  copy.close()
  assert.equal((await h.deploy()).code, 0)
  assert.equal(h.restarts(), 2, 'nothing new, no restart')
})

test('commits made in this checkout are deployed after a push', async (t) => {
  const h = await host(t)
  h.commit({ 'app/page': 'two' })
  h.git(h.live, 'pull', '--quiet', '--ff-only')
  assert.equal((await h.deploy()).code, 0)
  assert.equal(h.served(), 'two')
})

test('changes outside the app do not interrupt a study session', async (t) => {
  const h = await host(t)
  const target = h.commit({ 'README.md': 'Hello' })
  assert.equal((await h.deploy()).code, 0)
  assert.equal(h.head(), target)
  assert.equal(h.restarts(), 1)
})

test('a commit that does not build never reaches the running app', async (t) => {
  const h = await host(t)
  h.commit({ 'app/page': 'BROKEN' })
  const { code, output } = await h.deploy()
  assert.equal(code, 1)
  assert.match(output, /Deployment failed/)
  assert.equal(h.head(), h.first)
  assert.equal(h.served(), 'one')
  assert.equal(h.restarts(), 1)
  assert.ok(!existsSync(join(h.state, 'stage')))
  h.commit({ 'app/page': 'fixed' })
  assert.equal((await h.deploy()).code, 0)
  assert.equal(h.served(), 'fixed')
})

for (const [name, page] of [
  ['is unhealthy', 'CRASH'],
  ['fails to build in the live folder', 'BROKEN_LIVE'],
]) {
  test(`a version that ${name} is replaced by the previous build`, async (t) => {
    const h = await host(t)
    const target = h.commit({ 'app/page': page, 'package-lock.json': 'new' })
    const { code, output } = await h.deploy()
    assert.equal(code, 1)
    assert.match(output, /The previous build is running/)
    assert.equal(h.served(), 'one')
    assert.equal(h.modules(), '')
    assert.equal(h.head(), target, 'history is never rewound')
    assert.deepEqual(h.notes(), ['kept'])
    // A later restart keeps the restored build, and a fix replaces it.
    execFileSync('sh', ['deploy/build.sh', '--check'], { cwd: h.live })
    h.commit({ 'app/page': 'fixed' })
    assert.equal((await h.deploy()).code, 0)
    assert.equal(h.served(), 'fixed')
  })
}

test('local work stops a deployment and is left alone', async (t) => {
  const h = await host(t)
  h.commit({ 'app/page': 'two' })
  const refused = async (reason: RegExp) => {
    const { code, output } = await h.deploy()
    assert.equal(code, 1)
    assert.match(output, reason)
    assert.equal(h.served(), 'one')
    assert.equal(h.restarts(), 1)
  }
  writeFileSync(join(h.live, 'app/page'), 'draft')
  await refused(/local changes/)
  assert.equal(readFileSync(join(h.live, 'app/page'), 'utf8'), 'draft')
  h.git(h.live, 'checkout', '--quiet', 'app/page')

  writeFileSync(join(h.live, 'new-file'), 'draft')
  await refused(/local changes/)
  rmSync(join(h.live, 'new-file'))

  h.git(h.live, 'checkout', '--quiet', '-b', 'feature')
  await refused(/not on main/)
  h.git(h.live, 'checkout', '--quiet', 'main')

  h.git(h.live, 'commit', '--quiet', '--allow-empty', '-m', 'Unpushed')
  const local = h.head()
  await refused(/commits that are not on the remote/)
  assert.equal(h.head(), local)
})

test('a commit cannot bring its own data folder', async (t) => {
  const h = await host(t)
  mkdirSync(join(h.dev, '.data'))
  writeFileSync(join(h.dev, '.data/folio.sqlite'), 'overwrite')
  h.git(h.dev, 'add', '--force', '.data/folio.sqlite')
  h.commit({ 'app/page': 'two' })
  const { code, output } = await h.deploy()
  assert.equal(code, 1)
  assert.match(output, /\.data folder/)
  assert.deepEqual(h.notes(), ['kept'])
})
