import { callback } from '../../../lib/auth'
export async function GET(req: Request) {
  const host = req.headers.get('host')
  if (!/^127\.0\.0\.1(:\d+)?$/.test(host || ''))
    return new Response('Use the loopback address.', { status: 403 })
  let result = 'failed'
  try {
    await callback(new URL(req.url).searchParams)
    result = 'connected'
  } catch {}
  return Response.redirect('http://' + host + '/?connection=' + result, 303)
}
