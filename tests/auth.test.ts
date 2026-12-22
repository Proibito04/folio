import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, afterEach, before, test } from 'node:test'
import { exportJWK, generateKeyPair, SignJWT, type JWTPayload } from 'jose'

const issuer = 'https://auth.openai.com'
const endpoint = issuer + '/api/accounts/'
const resource = 'https://api.openai.com/v1'
const host = '127.0.0.1:3177'
const client = 'test-client'
const scope = 'openid email resource.invoke chatgpt.tokens.use.direct'
const email = 'learner@example.invalid'
const origin = 'http://' + host

// The auth module resolves its storage path at import time. Supply a separate
// directory and replace fetch before loading any application modules.
const data = mkdtempSync(join(tmpdir(), 'folio-auth-test-'))
const previousData = process.env.FOLIO_DATA
const previousFetch = globalThis.fetch
const calls: Request[] = []
const replies: { url: string; response: Response }[] = []
let keys: Awaited<ReturnType<typeof generateKeyPair>>
let auth: typeof import('../lib/auth')
let local: typeof import('../lib/local')
let ai: typeof import('../app/api/ai/route')
let account: typeof import('../app/api/account/route')

before(async () => {
  process.env.FOLIO_DATA = data
  keys = await generateKeyPair('RS256')
  const jwk = { ...(await exportJWK(keys.publicKey)), kid: 'local-test-key', alg: 'RS256' }
  globalThis.fetch = async (input, init) => {
    const req = new Request(input, init)
    if (req.url === issuer + '/.well-known/jwks.json') return Response.json({ keys: [jwk] })
    calls.push(req)
    const next = replies.shift()
    assert.ok(next, 'Unexpected fetch to ' + req.url)
    assert.equal(req.url, next.url)
    return next.response
  }
  local = await import('../lib/local')
  assert.equal(local.dir, data)
  auth = await import('../lib/auth')
  ai = await import('../app/api/ai/route')
  account = await import('../app/api/account/route')
})

afterEach(() => {
  rmSync(join(data, 'connections.json'), { force: true })
  calls.length = 0
  assert.deepEqual(
    replies.splice(0).map((r) => r.url),
    [],
    'unused mock responses',
  )
})

after(() => {
  globalThis.fetch = previousFetch
  if (previousData === undefined) delete process.env.FOLIO_DATA
  else process.env.FOLIO_DATA = previousData
  rmSync(data, { recursive: true, force: true })
})

function begin(index = -1) {
  const url = new URL(auth.authorize(host, index))
  const query = url.searchParams
  const params = new URLSearchParams({ state: query.get('state')!, code: 'local-code', client_id: client })
  return { url, query, params }
}

async function tokenFor(flow: ReturnType<typeof begin>, claims: JWTPayload = {}, overrides = {}) {
  const identity = await new SignJWT({
    iss: issuer,
    aud: client,
    sub: 'student',
    email,
    nonce: flow.query.get('nonce'),
    exp: Math.floor(Date.now() / 1000) + 600,
    ...claims,
  })
    .setProtectedHeader({ alg: 'RS256', kid: 'local-test-key' })
    .sign(keys.privateKey)
  const response = Response.json({
    access_token: 'local-access',
    refresh_token: 'local-refresh',
    id_token: identity,
    expires_in: 3600,
    scope,
    ...overrides,
  })
  replies.push({ url: endpoint + 'oauth/token', response })
}

async function connect(overrides = {}) {
  const flow = begin()
  await tokenFor(flow, {}, overrides)
  await auth.callback(flow.params)
  return flow
}

const line = (type: string, delta?: string) => 'data: ' + JSON.stringify({ type, delta }) + '\r\n'
const delta = (text: string) => line('response.output_text.delta', text)
const complete = line('response.completed')

function aiRequest(consent: boolean, source = origin) {
  return new Request(origin + '/api/ai', {
    method: 'POST',
    headers: { host, origin: source, 'content-type': 'application/json' },
    body: JSON.stringify({ task: 'feedback', input: 'Synthetic answer', consent }),
  })
}

test('loopback and same-origin checks guard account and AI routes before any network call', async () => {
  const localGet = new Request(origin + '/api/account', { headers: { host } })
  assert.equal(local.local(localGet), true)
  assert.equal(local.local(aiRequest(true)), true)
  assert.equal(local.local(new Request(origin, { method: 'POST', headers: { host } })), false)
  const otherHost = new Request(origin, { headers: { host: 'outside.invalid' } })
  assert.equal(account.GET(otherHost).status, 403)
  const crossSite = new Request(origin, { headers: { host, 'sec-fetch-site': 'cross-site' } })
  assert.equal(account.GET(crossSite).status, 403)
  assert.equal((await ai.POST(aiRequest(true, 'http://localhost:3000'))).status, 403)
  assert.equal(calls.length, 0)
})

test('login uses fresh PKCE, state and nonce values, rejects stale, declined and replayed callbacks', async (t) => {
  const first = begin()
  const second = begin()
  assert.equal(first.url.origin + first.url.pathname, endpoint + 'authorize')
  assert.equal(first.query.get('client_id'), 'dynamic_agent_client')
  assert.equal(first.query.get('redirect_uri'), origin + '/auth/callback')
  assert.equal(first.query.get('resource'), resource)
  assert.equal(first.query.get('code_challenge_method'), 'S256')
  assert.equal(first.query.has('code_verifier'), false)
  assert.ok(first.query.get('scope')?.split(' ').includes('chatgpt.tokens.use.direct'))
  assert.equal(first.query.get('ext_agent_host_id'), second.query.get('ext_agent_host_id'))
  for (const key of ['state', 'nonce', 'code_challenge']) {
    assert.ok(first.query.get(key))
    assert.notEqual(first.query.get(key), second.query.get(key))
  }
  await assert.rejects(auth.callback(first.params), /Invalid state/)
  second.params.set('error', 'access_denied')
  await assert.rejects(auth.callback(second.params), /Authorization declined/)
  await assert.rejects(auth.callback(second.params), /Invalid state/)
  const expired = begin()
  const later = Date.now() + 11 * 60_000
  t.mock.method(Date, 'now', () => later)
  await assert.rejects(auth.callback(expired.params), /Invalid state/)
  assert.equal(calls.length, 0)
})

test('verified sign-in can lack plan permission and never falls back to another API', async () => {
  await connect({ scope: 'openid email chatgpt.tokens.use.direct.extra' })
  assert.deepEqual(auth.accountInfo(), { active: 0, accounts: [{ email, connected: true, sharing: false }] })
  await assert.rejects(auth.infer('Instructions', 'Input'), /plan usage is not enabled/)
  assert.equal(calls.length, 1)
})

for (const [claim, value] of Object.entries({
  iss: 'https://other.invalid',
  aud: 'other-client',
  nonce: 'unrelated',
  exp: 1,
})) {
  test('an identity with an invalid ' + claim + ' claim never connects', async () => {
    const flow = begin()
    await tokenFor(flow, { [claim]: value })
    await assert.rejects(auth.callback(flow.params), /claim|Unverified identity/i)
    assert.equal(auth.accountInfo().active, -1)
    assert.ok(auth.accountInfo().accounts.every((a) => !a.connected && !a.sharing))
  })
}

test('reconnecting requires the registered client and the same subject', async () => {
  await connect()
  const original = auth.accountInfo()
  const other = begin(0)
  assert.equal(other.query.get('client_id'), client)
  other.params.set('client_id', 'other-client')
  await assert.rejects(auth.callback(other.params), /Invalid registration/)
  const switchSubject = begin(0)
  await tokenFor(switchSubject, { sub: 'other-user' })
  await assert.rejects(auth.callback(switchSubject.params), /Unverified identity/)
  assert.deepEqual(auth.accountInfo(), original)
})

test('mock token exchange, explicit consent, model selection, streaming response and sign-out', async () => {
  const flow = await connect()
  const exchange = new URLSearchParams(await calls[0].text())
  assert.equal(calls[0].method, 'POST')
  assert.equal(exchange.get('grant_type'), 'authorization_code')
  assert.equal(exchange.get('client_id'), client)
  assert.equal(exchange.get('code'), 'local-code')
  assert.equal(exchange.get('resource'), resource)
  assert.equal(exchange.get('redirect_uri'), flow.query.get('redirect_uri'))
  const challenge = createHash('sha256').update(exchange.get('code_verifier')!).digest('base64url')
  assert.equal(challenge, flow.query.get('code_challenge'))
  if (process.platform !== 'win32') assert.equal(statSync(join(data, 'connections.json')).mode & 0o077, 0)
  const info = account.GET(new Request(origin + '/api/account', { headers: { host } }))
  assert.equal(info.headers.get('cache-control'), 'no-store')
  assert.deepEqual(await info.json(), { active: 0, accounts: [{ email, connected: true, sharing: true }] })
  assert.equal((await ai.POST(aiRequest(false))).status, 400)
  assert.equal(calls.length, 1)

  const result = { result: 'correct', feedback: 'Synthetic feedback' }
  replies.push(
    {
      url: resource + '/models',
      response: Response.json({
        models: [
          { visibility: 'hidden', slug: 'hidden-model' },
          { visibility: 'list', slug: 'test-model' },
        ],
      }),
    },
    { url: resource + '/responses', response: new Response(delta(JSON.stringify(result)) + complete) },
  )
  const response = await ai.POST(aiRequest(true))
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), result)
  assert.equal(calls[1].method, 'GET')
  assert.equal(calls[2].method, 'POST')
  for (const req of calls.slice(1)) assert.equal(req.headers.get('authorization'), 'Bearer local-access')
  const body = await calls[2].json()
  assert.equal(body.model, 'test-model')
  assert.equal(body.store, false)
  assert.equal(body.stream, true)
  assert.deepEqual(body.input, [{ role: 'user', content: 'Synthetic answer' }])

  replies.push({ url: endpoint + 'oauth/revoke', response: new Response(null, { status: 204 }) })
  assert.equal(await auth.changeAccount(0, true), true)
  const revoke = new URLSearchParams(await calls[3].text())
  assert.equal(revoke.get('token'), 'local-refresh')
  assert.equal(auth.accountInfo().active, -1)
  await assert.rejects(auth.infer('Instructions', 'Input'), /plan usage is not enabled/)
})

test('a refresh that loses plan permission stops before model lookup', async () => {
  await connect({ expires_in: 30 })
  replies.push({
    url: endpoint + 'oauth/token',
    response: Response.json({
      access_token: 'renewed',
      expires_in: 3600,
      scope: 'openid email',
    }),
  })
  await assert.rejects(auth.infer('Instructions', 'Input'), /Connection changed/)
  assert.equal(calls.length, 2)
  const refresh = new URLSearchParams(await calls[1].text())
  assert.equal(refresh.get('grant_type'), 'refresh_token')
  assert.equal(refresh.get('refresh_token'), 'local-refresh')
  assert.equal(auth.accountInfo().accounts[0].sharing, false)
})

test('stream parsing handles split UTF-8 characters, CRLF and a final line without a newline', async () => {
  const text = ': keepalive\r\n' + delta('  Oggi ') + delta('è martedì  ') + complete.trimEnd()
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const byte of new TextEncoder().encode(text)) controller.enqueue(Uint8Array.of(byte))
      controller.close()
    },
  })
  assert.equal(await auth.completedText(new Response(stream)), 'Oggi è martedì')
})

test('a checklist of interrupted streams never yields partial text', async () => {
  const partial = delta('partial')
  for (const tail of [
    '',
    'data: [DONE]\n',
    line('response.failed'),
    line('response.incomplete'),
    line('error'),
  ]) {
    await assert.rejects(auth.completedText(new Response(partial + tail)), /Incomplete|could not complete/)
  }
  await assert.rejects(auth.completedText(new Response(complete)), /Incomplete/)
  await assert.rejects(auth.completedText(new Response(null, { status: 403 })), /failed \(403\)/)
})

test('private HTTPS origin accepts same-origin study requests and keeps account management on loopback', async () => {
  const prior = process.env.FOLIO_ORIGIN
  const domain = 'folio.edo'
  const url = 'https://' + domain
  const remote = (method: string, extra: Record<string, string> = {}) =>
    new Request(url + '/api/account', {
      method,
      headers: { host: domain, 'x-forwarded-proto': 'https', ...extra },
    })
  try {
    delete process.env.FOLIO_ORIGIN
    assert.equal(local.local(remote('GET')), false)
    process.env.FOLIO_ORIGIN = url
    const read = account.GET(remote('GET'))
    assert.equal(read.status, 200)
    assert.equal((await read.json()).remote, true)
    const write = remote('POST', { origin: url, 'sec-fetch-site': 'same-origin' })
    assert.equal(local.local(write), true)
    assert.equal((await account.POST(write)).status, 403)
    assert.equal(local.local(remote('GET', { host: 'other.edo' })), false)
    assert.equal(local.local(remote('GET', { 'x-forwarded-proto': 'http' })), false)
    assert.equal(local.local(remote('POST')), false)
    assert.equal(local.local(remote('POST', { origin: 'http://folio.edo' })), false)
    assert.equal(local.local(remote('POST', { origin: 'https://other.edo' })), false)
    assert.equal(local.local(remote('GET', { 'sec-fetch-site': 'cross-site' })), false)
    assert.equal(local.local(aiRequest(true)), true)
  } finally {
    if (prior === undefined) delete process.env.FOLIO_ORIGIN
    else process.env.FOLIO_ORIGIN = prior
  }
})
