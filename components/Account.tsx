import { useState } from 'react'
import { CheckCircle2, ExternalLink, HardDrive, SunMoon, UserRound } from 'lucide-react'
import { Modal } from './Common'
import { ThemeSelector } from './ThemeSelector'
import { TimeOfDayPhoto } from './TimeOfDayPhoto'
import { message, request } from '../lib/client'
export interface Accounts {
  active: number
  remote?: boolean
  accounts: { email: string; sharing: boolean; connected: boolean }[]
}
export function Settings({
  info,
  setInfo,
  notice,
  close,
}: {
  info: Accounts
  setInfo: (value: Accounts) => void
  notice: string
  close: () => void
}) {
  const [status, setStatus] = useState(notice)
  const [busy, setBusy] = useState(false)
  const active = info.accounts[info.active]
  async function action(action: string, index = -1) {
    setBusy(true)
    setStatus('')
    try {
      if (action === 'test') {
        const data = await request('ai', { task: 'test', input: '', consent: true })
        setStatus('Completed with ' + data.model + ' · ' + data.text)
        return
      }
      const result = await request('account', { action, index })
      if (result.url) {
        location.assign(result.url)
        return
      }
      setInfo(result)
      if (!result.revoked)
        setStatus(
          'Signed out here. Remote revocation was not confirmed. Disconnect Folio in ChatGPT settings.',
        )
    } catch (error) {
      setStatus(message(error))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal title="Settings" close={close}>
      <div className="stack">
        <h3 className="row">
          <SunMoon size={19} />
          Appearance
        </h3>
        <ThemeSelector />
        <hr />
        <h3 className="row">
          <HardDrive size={19} />
          {info.remote ? 'Private server storage' : 'Local storage'}
        </h3>
        <p>
          {info.remote
            ? 'Your courses, PDFs, answers and progress are saved on the Folio server. Stay connected to Tailscale while studying.'
            : 'Courses, PDFs, answers and progress are stored on this computer. You can study offline.'}
        </p>
        {!info.remote && !active?.connected ? <TimeOfDayPhoto className="loginPhoto" /> : <hr />}
        <h3 className="row">
          <UserRound size={19} />
          ChatGPT connection
        </h3>
        {info.remote ? (
          <p>
            Manage ChatGPT connections at <strong>127.0.0.1:3177</strong> on the Folio host and reload this
            page. You can study without connecting ChatGPT.
          </p>
        ) : (
          <p>
            Sign in, choose your workspace and allow plan usage to generate lessons or get feedback. You’ll
            see what’s sent before each request. Folio never switches to API billing.
          </p>
        )}
        {info.accounts.map((account, i) => (
          <div className="inset stack" key={i}>
            <strong className="row">
              {i === info.active && <CheckCircle2 size={16} />} {account.email} · {i + 1}
            </strong>
            <span className="small">
              {!account.connected
                ? 'Signed out'
                : account.sharing
                  ? 'ChatGPT plan usage enabled'
                  : 'Plan usage unavailable'}
            </span>
            {!info.remote && (
              <div className="row wrap">
                {i !== info.active && account.connected && (
                  <button className="link" disabled={busy} onClick={() => action('select', i)}>
                    Use account
                  </button>
                )}
                <button className="link" disabled={busy} onClick={() => action('login', i)}>
                  Reconnect
                </button>
                {account.connected && (
                  <button disabled={busy} className="link" onClick={() => action('logout', i)}>
                    Sign out
                  </button>
                )}
              </div>
            )}
          </div>
        ))}
        {!info.remote && (
          <button className="primary gpt" disabled={busy} onClick={() => action('login')}>
            {info.accounts.length ? 'Add ChatGPT account' : 'Continue with ChatGPT'}
          </button>
        )}
        {active?.sharing && (
          <>
            <p>
              Test your plan by sending “Reply with exactly: Plan access confirmed.” No course material is
              included.
            </p>
            <div className="spread">
              <button className="secondary" disabled={busy} onClick={() => action('test')}>
                Test connection
              </button>
              <a className="link" href="https://chatgpt.com/#settings/Usage" target="_blank" rel="noreferrer">
                Manage usage <ExternalLink size={14} />
              </a>
            </div>
          </>
        )}
        {(status || busy) && (
          <div className="inset" role="status">
            {busy ? 'Connecting…' : status}
          </div>
        )}
      </div>
    </Modal>
  )
}
