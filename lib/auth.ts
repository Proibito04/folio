import { readFileSync, renameSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { createRemoteJWKSet, jwtVerify } from 'jose'
import { dir } from './local'
import { effortLevels, type Effort } from './path'

const issuer = 'https://auth.openai.com'
const endpoint = issuer + '/api/accounts/'
const resource = 'https://api.openai.com/v1'
const jwks = createRemoteJWKSet(new URL(issuer + '/.well-known/jwks.json'))
const planScope = 'chatgpt.tokens.use.direct'
const file = join(dir, 'connections.json')
const random = () => randomBytes(32).toString('base64url')
interface Credentials {
  access_token: string
  refresh_token?: string
  id_token?: string
  scope: string
  expires_in: number
}
interface Account {
  client: string
  sub?: string
  email?: string
  token?: Credentials
  expires?: number
}
interface Connections {
  host: string
  accounts: Account[]
  active: number
  pending?: {
    state: string
    nonce: string
    verifier: string
    redirect: string
    index: number
    expires: number
  }
}
function save(data: Connections) {
  const temp = file + '.' + random()
  writeFileSync(temp, JSON.stringify(data), { mode: 0o600 })
  renameSync(temp, file)
}
function read(): Connections {
  if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf-8'))
  const data = { host: 'urn:uuid:' + randomUUID(), accounts: [], active: -1 }
  save(data)
  return data
}
const allowed = (a?: Account) => !!a?.token?.scope?.split(/\s+/).includes(planScope)
export function accountInfo() {
  const data = read()
  return {
    active: data.active,
    accounts: data.accounts.map((a, i) => ({
      email: a.email || 'Connection ' + (i + 1),
      connected: !!a.token,
      sharing: allowed(a),
    })),
  }
}
export function authorize(host: string, index = -1) {
  const data = read()
  const account = data.accounts[index]
  const redirect =
    'http://127.0.0.1' + (host.includes(':') ? ':' + host.split(':')[1] : '') + '/auth/callback'
  const pending = {
    state: random(),
    nonce: random(),
    verifier: random(),
    redirect,
    index,
    expires: Date.now() + 600000,
  }
  data.pending = pending
  save(data)
  const params = new URLSearchParams({
    client_id: account?.client || 'dynamic_agent_client',
    ext_agent_host_id: data.host,
    response_type: 'code',
    redirect_uri: redirect,
    scope: 'openid profile email offline_access resource.invoke ' + planScope,
    resource,
    state: pending.state,
    nonce: pending.nonce,
    code_challenge_method: 'S256',
    code_challenge: createHash('sha256').update(pending.verifier).digest('base64url'),
  })
  if (!account) params.set('agent_name_hint', 'Folio Study')
  else if (account.email) params.set('login_hint', account.email)
  return endpoint + 'authorize?' + params
}
async function exchange(params: Record<string, string>): Promise<Credentials> {
  const response = await fetch(endpoint + 'oauth/token', {
    method: 'POST',
    body: new URLSearchParams({ ...params, resource }),
    signal: AbortSignal.timeout(20000),
  })
  if (!response.ok) throw Error('ChatGPT authorization expired. Please reconnect.')
  const token = await response.json()
  if (!token.access_token || !Number.isFinite(token.expires_in)) throw Error('Incomplete token response')
  return token
}
export async function callback(params: URLSearchParams) {
  const data = read()
  const pending = data.pending
  if (!pending || pending.expires < Date.now() || params.get('state') !== pending.state)
    throw Error('Invalid state')
  delete data.pending
  save(data)
  const code = params.get('code')
  if (params.has('error') || !code) throw Error('Authorization declined')
  let index = pending.index
  const prior = data.accounts[index]
  const client = params.get('client_id') || prior?.client
  if (!client || client === 'dynamic_agent_client' || (prior && prior.client !== client))
    throw Error('Invalid registration')
  if (!prior) {
    if (data.accounts.some((a) => a.client === client)) throw Error('Registration already exists')
    index = data.accounts.push({ client }) - 1
    save(data)
  }
  const token = await exchange({
    grant_type: 'authorization_code',
    code,
    code_verifier: pending.verifier,
    client_id: client,
    redirect_uri: pending.redirect,
  })
  if (!token.id_token) throw Error('Missing identity')
  const { payload } = await jwtVerify(token.id_token, jwks, {
    issuer,
    audience: client,
    algorithms: ['RS256'],
    requiredClaims: ['sub', 'exp', 'nonce'],
  })
  if (payload.nonce !== pending.nonce || (prior?.sub && payload.sub !== prior.sub))
    throw Error('Unverified identity')
  const current = read()
  current.accounts[index] = {
    client,
    sub: payload.sub,
    email: typeof payload.email === 'string' ? payload.email : undefined,
    token,
    expires: Date.now() + token.expires_in * 1000,
  }
  current.active = index
  save(current)
}
export async function changeAccount(index: number, signOut: boolean) {
  const data = read()
  const account = data.accounts[index]
  if (!account?.token) throw Error('Please reconnect.')
  if (!signOut) {
    data.active = index
    save(data)
    return true
  }
  const refresh = account.token.refresh_token
  delete account.token
  if (data.active === index) data.active = -1
  save(data)
  if (!refresh) return true
  for (let i = 0; i < 2; i++) {
    try {
      const response = await fetch(endpoint + 'oauth/revoke', {
        method: 'POST',
        body: new URLSearchParams({
          token: refresh,
          token_type_hint: 'refresh_token',
          client_id: account.client,
        }),
        signal: AbortSignal.timeout(8000),
      })
      if (response.ok) return true
      if (response.status < 500) break
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  return false
}
const refreshes = new Map<string, Promise<void>>()
async function refresh(account: Account, index: number) {
  const old = account.token!
  if (!old.refresh_token) throw Error('Reconnect to ChatGPT to renew access.')
  const token = await exchange({
    client_id: account.client,
    grant_type: 'refresh_token',
    refresh_token: old.refresh_token,
  })
  const data = read()
  const current = data.accounts[index]
  if (current?.token?.access_token !== old.access_token) return
  current.token = { ...old, ...token }
  current.expires = Date.now() + token.expires_in * 1000
  save(data)
}

async function access() {
  const data = read()
  const account = data.accounts[data.active]
  if (!allowed(account)) throw Error('ChatGPT plan usage is not enabled. Check your connection in Settings.')
  if (!account.expires || account.expires < Date.now() + 60000) {
    const key = account.client
    if (!refreshes.has(key))
      refreshes.set(
        key,
        refresh(account, data.active).finally(() => refreshes.delete(key)),
      )
    await refreshes.get(key)
  }
  const updated = read()
  const selected = updated.accounts[updated.active]
  if (updated.active !== data.active || !allowed(selected))
    throw Error('Connection changed. Please try again.')
  return { Authorization: 'Bearer ' + selected.token!.access_token }
}

export class InferError extends Error {
  constructor(
    message: string,
    public code?: string,
    public status?: number,
  ) {
    super(message)
  }
}
const usageLimit = 'subscription_sharing_usage_limit_exceeded'
const usageMessage = 'ChatGPT plan usage limit reached. Check ChatGPT settings → Usage before trying again.'
async function requestError(response: Response) {
  let code: string | undefined
  try {
    code = JSON.parse(await response.text()).error?.code
  } catch {}
  return new InferError(
    code === usageLimit
      ? usageMessage
      : 'ChatGPT request failed (' + response.status + '). Check your plan and permissions.',
    code,
    response.status,
  )
}

export async function completedText(response: Response) {
  if (!response.ok || !response.body) throw await requestError(response)
  let text = '',
    buffer = ''
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  try {
    while (true) {
      const { done, value } = await reader.read()
      buffer += value || ''
      const lines = buffer.split(/\r?\n/)
      buffer = done ? '' : lines.pop()!
      for (const line of lines) {
        if (!line.startsWith('data:')) continue
        const part = line.slice(5).trim()
        if (!part || part === '[DONE]') continue
        const event = JSON.parse(part)
        if (event.type === 'response.output_text.delta') text += event.delta
        if (event.type === 'response.completed' && text.trim()) return text.trim()
        if (['error', 'response.failed', 'response.incomplete'].includes(event.type)) {
          const code = event.response?.error?.code ?? event.code
          throw new InferError(
            code === usageLimit
              ? usageMessage
              : 'ChatGPT could not complete this request. Check your plan usage or retry later.',
            code,
          )
        }
      }
      if (done) break
    }
    throw Error('Incomplete response. Please retry.')
  } finally {
    await reader.cancel().catch(() => {})
  }
}
function deadline(ms: number, signal?: AbortSignal) {
  const timeout = AbortSignal.timeout(ms)
  return signal ? AbortSignal.any([signal, timeout]) : timeout
}
interface Model {
  visibility: string
  slug: string
  display_name?: string
  supported_reasoning_levels?: { effort: string }[]
}
const effortsOf = (model: Model) =>
  effortLevels.filter((level) => model.supported_reasoning_levels?.some((l) => l.effort === level))
async function catalog(headers: Record<string, string>, signal?: AbortSignal) {
  const response = await fetch(resource + '/models', {
    headers,
    cache: 'no-store',
    signal: deadline(15000, signal),
  })
  if (!response.ok) throw Error('Could not access models. Reconnect or check workspace permissions.')
  const { models = [] }: { models?: Model[] } = await response.json()
  // Keep the server's order. The first listed model is the default.
  return models.filter((m) => m.visibility === 'list')
}
export async function listModels() {
  return (await catalog(await access())).map((m) => ({
    slug: m.slug,
    name: m.display_name || m.slug,
    efforts: effortsOf(m),
  }))
}

interface InferOptions {
  background?: boolean
  /** Recheck consent immediately after the potentially slow catalogue request. */
  guard?: () => void
  /** Used only while the connected account still offers it. */
  model?: string
  /** Used only if the model supports it. */
  effort?: Effort
  /** JPEG pages as data URLs. */
  images?: { label: string; url: string }[]
  timeout?: number
  signal?: AbortSignal
}
/** Keep two positions available for the independent subject and English
 * requests, even if several courses are generating modules at once. */
const maxRequests = 6
const maxBackground = 4
type Waiting = { background: boolean; begin: () => void }
const runtime = globalThis as typeof globalThis & {
  folioRequests?: { active: number; background: number; queue: Waiting[] }
}
const requests = (runtime.folioRequests ??= { active: 0, background: 0, queue: [] })
function admit() {
  while (requests.active < maxRequests && requests.queue.length) {
    const next = requests.queue.findIndex((request) => !request.background)
    if (next < 0 && requests.background >= maxBackground) return
    const [request] = requests.queue.splice(Math.max(0, next), 1)
    request.begin()
  }
}
function reserve(background: boolean, signal?: AbortSignal) {
  return new Promise<() => void>((resolve, reject) => {
    signal?.throwIfAborted()
    const abort = () => {
      const index = requests.queue.indexOf(request)
      if (index >= 0) requests.queue.splice(index, 1)
      reject(signal?.reason)
    }
    const request = {
      background,
      begin: () => {
        signal?.removeEventListener('abort', abort)
        requests.active++
        if (background) requests.background++
        resolve(() => {
          requests.active--
          if (background) requests.background--
          admit()
        })
      },
    }
    signal?.addEventListener('abort', abort, { once: true })
    requests.queue.push(request)
    admit()
  })
}

export async function infer(instructions: string, input: string, options: InferOptions = {}) {
  const release = await reserve(!!options.background, options.signal)
  try {
    return await send(instructions, input, options)
  } finally {
    release()
  }
}

async function send(instructions: string, input: string, options: InferOptions) {
  options.signal?.throwIfAborted()
  const headers = await access()
  const models = await catalog(headers, options.signal)
  const chosen = models.find((m) => m.slug === options.model) ?? models[0]
  if (!chosen) throw Error('No models are available in this workspace.')
  const model = chosen.slug
  const effort = effortsOf(chosen).find((level) => level === options.effort)
  const content = options.images?.length
    ? [
        { type: 'input_text', text: input },
        ...options.images.flatMap((image) => [
          { type: 'input_text', text: image.label },
          { type: 'input_image', image_url: image.url },
        ]),
      ]
    : input
  options.signal?.throwIfAborted()
  options.guard?.()
  const stream = await fetch(resource + '/responses', {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      instructions,
      ...(effort ? { reasoning: { effort } } : {}),
      input: [{ role: 'user', content }],
      store: false,
      stream: true,
    }),
    signal: deadline(options.timeout ?? 90000, options.signal),
  })
  return { model, text: await completedText(stream) }
}
