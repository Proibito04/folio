// Receives GitHub push webhooks and asks systemd to deploy. It runs as an
// unprivileged user and only writes a flag file, so nothing in a request
// reaches the deployment, which looks up main on its own.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'

const { CREDENTIALS_DIRECTORY, STATE_DIRECTORY, FOLIO_REPO, FOLIO_REPO_ID } = process.env
const port = Number(process.env.FOLIO_WEBHOOK_PORT || 3458)
const secret = readFileSync(join(CREDENTIALS_DIRECTORY, 'webhook.secret'), 'utf8').trim()
if (secret.length < 32) throw new Error('The webhook secret is missing or too short.')
if (!FOLIO_REPO || !Number(FOLIO_REPO_ID)) throw new Error('Set FOLIO_REPO and FOLIO_REPO_ID.')

const maxBody = 5 * 1024 * 1024
const pending = join(STATE_DIRECTORY, 'pending')
// Every accepted push, kept for good. GitHub signs the body but not the delivery
// id, so both are stored: a captured body cannot come back under a new id.
const log = join(STATE_DIRECTORY, 'deliveries')
const seen = new Set(existsSync(log) ? readFileSync(log, 'utf8').split(/\s+/) : [])

async function receive(req) {
  // Tailscale removes the mount path before forwarding.
  if (!['/', '/hooks/folio-github'].includes(req.url)) return [404]
  if (req.method !== 'POST') return [405]
  const signature = req.headers['x-hub-signature-256'] ?? ''
  if (!/^sha256=[0-9a-f]{64}$/.test(signature)) return [401]
  if (Number(req.headers['content-length']) > maxBody) return [413]

  const chunks = []
  let length = 0
  for await (const chunk of req) {
    length += chunk.length
    if (length > maxBody) return [413]
    chunks.push(chunk)
  }
  const body = Buffer.concat(chunks)
  const expected = createHmac('sha256', secret).update(body).digest()
  if (!timingSafeEqual(expected, Buffer.from(signature.slice(7), 'hex'))) return [401]

  // The sender is GitHub from here on, so answers can say what happened.
  if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json') {
    return [415, 'Set the webhook content type to application/json.']
  }
  let push
  try {
    push = JSON.parse(body.toString('utf8'))
  } catch {
    return [400, 'Invalid JSON.']
  }
  if (push?.repository?.id !== Number(FOLIO_REPO_ID) || push.repository.full_name !== FOLIO_REPO) {
    return [403, 'Wrong repository.']
  }
  const event = req.headers['x-github-event']
  if (event === 'ping') return [200, 'Ready.']
  if (event !== 'push') return [200, 'Ignored: not a push.']
  if (push.ref !== 'refs/heads/main') return [200, 'Ignored: not main.']
  if (push.deleted) return [200, 'Ignored: main was deleted.']
  if (!/^[0-9a-f]{40}$/.test(push.after)) return [400, 'Invalid commit.']
  const delivery = req.headers['x-github-delivery'] ?? ''
  if (!/^[0-9a-zA-Z-]{1,64}$/.test(delivery)) return [400, 'Missing delivery id.']

  const digest = createHash('sha256').update(body).digest('hex')
  if (seen.has(digest) || seen.has(delivery)) return [200, 'Ignored: already received.']
  // The flag comes first. If either write fails, the same delivery can be sent again.
  writeFileSync(pending, '')
  appendFileSync(log, `${digest} ${delivery}\n`)
  seen.add(digest).add(delivery)
  return [202, `Queued ${push.after.slice(0, 12)}.`]
}

const server = createServer(
  { headersTimeout: 8000, requestTimeout: 15000, connectionsCheckingInterval: 1000 },
  async (req, res) => {
    let status = 503
    let message = ''
    try {
      ;[status, message = ''] = await receive(req)
    } catch (error) {
      console.error('Could not process a delivery:', error.code ?? error.name)
    }
    if (message) console.log(status, message)
    res.writeHead(status, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store', Connection: 'close' })
    res.end(message)
  },
)
server.maxConnections = 16
server.listen(port, '127.0.0.1', () => console.log('Listening on 127.0.0.1:' + server.address().port))
