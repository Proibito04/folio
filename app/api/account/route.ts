import { authorize, accountInfo, changeAccount } from '../../../lib/auth'
import { local, loopback, fail } from '../../../lib/local'
export function GET(req: Request) {
  if (!local(req)) return fail('Open the app locally.', 403)
  const info = accountInfo()
  return Response.json(loopback(req) ? info : { ...info, remote: true }, {
    headers: { 'Cache-Control': 'no-store' },
  })
}
export async function POST(req: Request) {
  if (!local(req) || !loopback(req)) return fail('Manage ChatGPT accounts on the Folio host.', 403)
  const { action, index } = await req.json()
  if (!Number.isInteger(index) || index < -1) return fail('Invalid account')
  if (action === 'login') return Response.json({ url: authorize(req.headers.get('host')!, index) })
  if (!['select', 'logout'].includes(action)) return fail('Invalid action')
  try {
    const revoked = await changeAccount(index, action === 'logout')
    return Response.json({ ...accountInfo(), revoked })
  } catch {
    return fail('Account unavailable. Try reconnecting.')
  }
}
