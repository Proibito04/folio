// Deploys origin's main to this checkout. folio-deploy.service runs it as the
// Folio user. Everything that can fail is tried in a separate copy first, and
// the running app only changes once that copy has installed and built.
import { execFileSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as sleep } from 'node:timers/promises'

const project = process.env.FOLIO_PROJECT
const remote = process.env.FOLIO_REMOTE
const state = process.env.STATE_DIRECTORY
const service = process.env.FOLIO_SERVICE || 'folio.service'
const health = process.env.FOLIO_HEALTH || 'http://127.0.0.1:3177'
const healthSeconds = Number(process.env.FOLIO_HEALTH_SECONDS || 60)
if (!project || !remote || !state) throw new Error('Set FOLIO_PROJECT, FOLIO_REMOTE and STATE_DIRECTORY.')

const stage = join(state, 'stage')
const backups = join(state, 'backups')
const marker = join(state, 'deployed')
const live = (path) => join(project, path)
// Folders are swapped with a rename, which only works inside the project: systemd
// mounts the state folder separately. TypeScript skips folders that start with a dot.
const upcoming = live('.deploy/next')
const previous = live('.deploy/previous')
const minute = 60_000

function run(command, args, options = {}) {
  execFileSync(command, args, { cwd: project, stdio: ['ignore', 'inherit', 'inherit'], ...options })
}
const git = (...args) => ['-c', 'core.hooksPath=/dev/null', ...args]
const read = (...args) =>
  execFileSync('git', git(...args), { cwd: project, encoding: 'utf8', timeout: minute }).trim()
function succeeds(command, args) {
  try {
    execFileSync(command, args, { cwd: project, stdio: 'ignore', timeout: minute })
    return true
  } catch (error) {
    if (error.status === 1) return false
    throw error
  }
}
const isAncestor = (a, b) => succeeds('git', ['merge-base', '--is-ancestor', a, b])
const upToDate = () => succeeds('sh', ['deploy/build.sh', '--check'])

/** Stops before touching anything if someone is working in this checkout. */
function checkCheckout(target) {
  if (read('branch', '--show-current') !== 'main') throw new Error('The checkout is not on main.')
  if (read('status', '--porcelain', '--untracked-files=all')) {
    throw new Error('The checkout has local changes. Commit, stash or move them first.')
  }
  if (!isAncestor('HEAD', target)) {
    throw new Error('Local main has commits that are not on the remote, or the remote was rewritten.')
  }
}

function prepare(target) {
  rmSync(stage, { recursive: true, force: true })
  mkdirSync(stage)
  const archive = join(state, 'stage.tar')
  run('git', git('archive', '--output', archive, target))
  run('tar', ['-xf', archive, '-C', stage])
  rmSync(archive)
  // Third-party install scripts and the build get no credentials.
  const { CREDENTIALS_DIRECTORY, GIT_SSH_COMMAND, STATE_DIRECTORY, ...env } = process.env
  const options = { cwd: stage, timeout: 10 * minute, env: { ...env, NEXT_TELEMETRY_DISABLED: '1' } }
  run('npm', ['ci', '--include=dev', '--no-audit', '--no-fund'], options)
  options.env.NODE_ENV = 'production'
  run(process.execPath, ['node_modules/next/dist/bin/next', 'build'], options)
}

/** A consistent copy, taken while Folio is running. The three latest are kept. */
function backUp() {
  const source = live('.data/folio.sqlite')
  if (!existsSync(source)) return
  mkdirSync(backups, { recursive: true, mode: 0o700 })
  const file = join(backups, `folio-${new Date().toISOString().replace(/\D/g, '')}.sqlite`)
  const db = new DatabaseSync(source, { readOnly: true })
  try {
    db.exec('PRAGMA busy_timeout=5000')
    db.prepare('VACUUM INTO ?').run(file)
  } finally {
    db.close()
  }
  chmodSync(file, 0o600)
  const copy = new DatabaseSync(file, { readOnly: true })
  try {
    if (copy.prepare('PRAGMA quick_check').get().quick_check !== 'ok')
      throw new Error('The backup is damaged.')
  } finally {
    copy.close()
  }
  for (const old of readdirSync(backups).sort().slice(0, -3)) rmSync(join(backups, old))
}

async function restart() {
  run('systemctl', ['--no-ask-password', 'restart', service], { timeout: 11 * minute })
  const deadline = Date.now() + healthSeconds * 1000
  while (Date.now() < deadline) {
    try {
      // This answer needs both the server and the database.
      const response = await fetch(health + '/api/state', { signal: AbortSignal.timeout(5000) })
      if (response.ok && Number.isInteger((await response.json()).rev)) return
    } catch {}
    await sleep(1000)
  }
  throw new Error('Folio did not become healthy after the restart.')
}

function useModules(from) {
  renameSync(from, live('node_modules'))
  run(process.execPath, ['scripts/worker.mjs'])
}

/** Copies everything the swap needs, so that it cannot fail halfway for lack of space. */
function makeReady() {
  rmSync(live('.deploy'), { recursive: true, force: true })
  mkdirSync(upcoming, { recursive: true })
  mkdirSync(previous)
  run('cp', ['-a', join(stage, 'node_modules'), upcoming])
  if (existsSync(live('.next'))) run('cp', ['-a', live('.next'), join(previous, 'next')])
}

async function activate() {
  try {
    if (existsSync(live('node_modules'))) renameSync(live('node_modules'), join(previous, 'node_modules'))
    useModules(join(upcoming, 'node_modules'))
    // build.sh compares dates, and the previous build may be newer than this commit.
    utimesSync(live('app'), new Date(), new Date())
    await restart()
    // build.sh falls back to the previous build without failing the service.
    if (!upToDate()) throw new Error('The build failed in the live folder.')
  } catch (error) {
    await rollBack(error)
    throw error
  }
}

/** Runs the previous build again. Git and the database stay as they are. */
async function rollBack(cause) {
  if (!existsSync(join(previous, 'next')) || !existsSync(join(previous, 'node_modules'))) return
  console.error(`${cause.message} Restoring the previous build.`)
  rmSync(live('node_modules'), { recursive: true, force: true })
  useModules(join(previous, 'node_modules'))
  rmSync(live('.next'), { recursive: true, force: true })
  renameSync(join(previous, 'next'), live('.next'))
  // Newer than the sources, so build.sh starts it as it is.
  utimesSync(live('.next/BUILD_ID'), new Date(), new Date())
  await restart()
  console.error('The previous build is running.')
}

async function deploy() {
  if (!existsSync(live('node_modules')) && existsSync(join(previous, 'node_modules'))) {
    renameSync(join(previous, 'node_modules'), live('node_modules')) // Power loss during a swap.
  }
  const ref = 'refs/remotes/origin/main'
  run(
    'git',
    git('fetch', '--quiet', '--no-tags', '--no-write-fetch-head', remote, '+refs/heads/main:' + ref),
    {
      timeout: 2 * minute,
    },
  )
  const target = read('rev-parse', ref)
  checkCheckout(target)
  if (read('ls-tree', '--name-only', target, '--', '.data')) throw new Error('main contains a .data folder.')

  const deployed = existsSync(marker) ? readFileSync(marker, 'utf8') : ''
  const inputs = execFileSync('sh', ['deploy/build.sh', '--inputs'], { cwd: project, encoding: 'utf8' })
  const skip =
    deployed &&
    upToDate() &&
    succeeds('git', ['diff', '--quiet', deployed, target, '--', ...inputs.trim().split(/\s+/)])
  if (!skip) {
    console.log('Trying ' + target)
    prepare(target)
    backUp()
    checkCheckout(target) // The build took a while.
    makeReady()
  }
  run('git', git('merge', '--quiet', '--ff-only', '--no-overwrite-ignore', target))
  if (skip) console.log(`${target} does not change the app. No restart.`)
  else await activate()
  writeFileSync(marker, target)
  console.log('Deployed ' + target)
}

try {
  await deploy()
} catch (error) {
  console.error('Deployment failed: ' + error.message)
  process.exitCode = 1
} finally {
  rmSync(stage, { recursive: true, force: true })
  // Kept only if the previous version could not be restored.
  if (existsSync(live('node_modules'))) rmSync(live('.deploy'), { recursive: true, force: true })
}
