'use client'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  BookOpen,
  ChartNoAxesColumn,
  Check,
  ChevronDown,
  GraduationCap,
  Plus,
  Route,
  Settings2,
  Settings as Cog,
  Sun,
  UserRound,
} from 'lucide-react'
import { localDay } from '../lib/dates'
import { message, request, RequestError, type Actions, type Screen } from '../lib/client'
import { resumeBlock } from '../lib/session'
import { reconcileClocks } from '../lib/lesson-clock'
import type { Workspace, Ref, Activity, Session } from '../lib/types'
import { Settings, type Accounts } from '../components/Account'
import { Logo } from '../components/Logo'
import { TimeOfDayPhoto } from '../components/TimeOfDayPhoto'
import { Today } from '../components/Today'
import { CoursePage, CourseForm, History } from '../components/Course'
import { AddMaterial, ViewSource } from '../components/Materials'
import { Study } from '../components/Study'
import { Statistics } from '../components/Statistics'
import { PathPage, PathToday } from '../components/Path'
import { MockExam } from '../components/Mock'

const nav = {
  Today: Sun,
  Course: BookOpen,
  Percorso: Route,
  Study: GraduationCap,
  Statistiche: ChartNoAxesColumn,
}
// Each screen has its own address, such as /#course, so the browser can go back to it.
const screens: Screen[] = ['Today', 'Course', 'Percorso', 'Study', 'Exam', 'Statistiche']
const address = (screen: Screen) => (screen === 'Today' ? '' : '#' + screen.toLowerCase())
const lessonPrefix = address('Percorso') + '/'
const lessonPath = (id: string) => lessonPrefix + encodeURIComponent(id) + '/'
const addressed = (hash: string) =>
  hash.startsWith(lessonPrefix) ? 'Percorso' : (screens.find((s) => address(s) === hash) ?? 'Today')
const currentBook = (w?: Workspace) => w?.books.find((b) => b.id === w.current)
const examRunning = (w?: Workspace) => {
  const mock = currentBook(w)?.mock
  return !!mock && !mock.finished
}
type Dialog = 'settings' | 'create' | 'edit' | 'history' | 'add'
export default function Home() {
  const [workspace, setWorkspace] = useState<Workspace>()
  const latest = useRef<Workspace>(undefined)
  const revision = useRef(0)
  const persisted = useRef<Workspace>(undefined)
  const pending = useRef<Workspace>(undefined)
  const saving = useRef(false)
  const [savingChanges, setSavingChanges] = useState(false)
  // Goes up when a course restarts, so late answers cannot bring the old one back.
  const restarts = useRef(0)
  const [round, setRound] = useState(0)
  const [error, setError] = useState('')
  const [today, setToday] = useState(localDay)
  const [accounts, setAccounts] = useState<Accounts>({ active: -1, accounts: [] })
  const [notice, setNotice] = useState('')
  const [hash, setHash] = useState('')
  const screen = addressed(hash)
  const [dialog, setDialog] = useState<Dialog>()
  const [menu, setMenu] = useState(false)
  const [ref, setRef] = useState<Ref>()
  // Only travel within known Folio entries when skipping steps from closed lessons.
  const position = useRef(0)
  const lastPosition = useRef(0)
  const navigate = useCallback((hash: string, replace = false) => {
    if (hash === location.hash) return
    if (replace) history.replaceState({ position: position.current }, '', '/' + hash)
    else {
      history.pushState({ position: ++position.current }, '', '/' + hash)
      lastPosition.current = position.current
    }
    setHash(hash)
  }, [])
  const picker = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let cancelled = false
    request('state')
      .then((data) => {
        if (cancelled) return
        revision.current = data.rev
        latest.current = persisted.current = data.workspace
        setWorkspace(data.workspace)
      })
      .catch((e) => setError(message(e)))
    request('account')
      .then(setAccounts)
      .catch(() => {})
    const status = new URLSearchParams(location.search).get('connection')
    if (status) {
      setNotice(
        status === 'connected'
          ? 'Signed in. Check plan access above.'
          : 'Could not complete authorization. Reconnect or continue locally.',
      )
      setDialog('settings')
      history.replaceState(history.state, '', '/')
    }
    lastPosition.current = position.current = history.state?.position ?? 0
    history.replaceState({ ...history.state, position: position.current }, '')
    setHash(location.hash)
    function travel() {
      const target: number | undefined = history.state?.position
      if (target === position.current) return
      // Back closes an open dialog first, and does not leave a running exam.
      const dialog = [...document.querySelectorAll('dialog[open]')].at(-1)
      dialog?.dispatchEvent(new Event('cancel', { cancelable: true }))
      if (target !== undefined && (dialog || examRunning(latest.current))) {
        history.go(position.current - target)
        return
      }
      if (target === undefined) {
        // An address typed by hand is a new entry after this one.
        history.replaceState({ position: ++position.current }, '')
        lastPosition.current = position.current
      } else {
        const w = latest.current
        if (w && location.hash.startsWith(lessonPrefix)) {
          const place = currentBook(w)?.place
          const back = target < position.current
          if (
            (!place || place.paused || !location.hash.startsWith(lessonPath(place.id))) &&
            (back ? target > 0 : target < lastPosition.current)
          ) {
            history.go(back ? -1 : 1)
            return
          }
        }
        position.current = target
        lastPosition.current = Math.max(lastPosition.current, target)
      }
      setHash(location.hash)
      setMenu(false)
    }
    window.addEventListener('popstate', travel)
    const timer = setInterval(() => setToday(localDay()), 15000)
    function outside(e: Event) {
      if (!picker.current?.contains(e.target as Node)) setMenu(false)
    }
    function escape(e: KeyboardEvent) {
      if (e.key === 'Escape') setMenu(false)
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      cancelled = true
      clearInterval(timer)
      window.removeEventListener('popstate', travel)
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [])
  const flush = useCallback(async () => {
    if (saving.current) return
    saving.current = true
    setSavingChanges(true)
    let reconciled = false
    try {
      while (pending.current) {
        const next = pending.current
        // Draft edits and timer ticks needn't resend every extracted PDF page.
        const index = next.books.findIndex((b) => b.id === next.current)
        const book = next.books[index]
        const saved = persisted.current
        const progressOnly =
          saved?.current === next.current &&
          saved.books.length === next.books.length &&
          next.books.every((b, i) =>
            i === index ? b.course === saved.books[i].course : b === saved.books[i],
          )
        const payload = progressOnly
          ? {
              index,
              id: book.id,
              progress: {
                session: book.session,
                place: book.place,
                mock: book.mock,
                time: book.time,
                studied: book.studied,
                runs: book.runs === saved.books[index].runs ? undefined : book.runs,
                // This list grows, and a small save can still be sent while the page closes.
                completions:
                  book.completions === saved.books[index].completions ? undefined : book.completions,
              },
            }
          : { workspace: next }
        let data
        try {
          data = await request('state', { ...payload, rev: revision.current })
        } catch (e) {
          // A matching revision acknowledges the exact time sent. On drift (including
          // a lost response), fetch the authoritative progress and retry at most once.
          if (reconciled || !saved || !(e instanceof RequestError) || e.status !== 409) throw e
          const fresh = await request('state')
          const merged = reconcileClocks(saved, pending.current, fresh.workspace)
          if (!merged) throw e
          reconciled = true
          revision.current = fresh.rev
          persisted.current = fresh.workspace
          pending.current = merged === fresh.workspace ? undefined : merged
          latest.current = merged
          setWorkspace(merged)
          continue
        }
        persisted.current = next
        revision.current = data.rev
        if (next === pending.current) pending.current = undefined
      }
      setError('')
    } catch (e) {
      setError(message(e))
    } finally {
      saving.current = false
      setSavingChanges(false)
    }
  }, [])
  useEffect(() => {
    // A final checkpoint can fail even after the player has unmounted.
    const retry = () => {
      if (pending.current) void flush()
    }
    window.addEventListener('online', retry)
    return () => window.removeEventListener('online', retry)
  }, [flush])
  function commit(value: Workspace) {
    latest.current = pending.current = value
    setWorkspace(value)
    void flush()
  }
  // Bound to the course on screen: a correction can arrive after switching.
  const id = workspace?.current
  const update = useCallback<Actions['update']>(
    (patch) => {
      const w = latest.current!
      const current = w.books.find((b) => b.id === id)
      if (round !== restarts.current || !current) return
      const change = typeof patch === 'function' ? patch(current) : patch
      if (change) commit({ ...w, books: w.books.map((b) => (b.id === id ? { ...b, ...change } : b)) })
    },
    [flush, id, round],
  )
  async function manage(action: 'reset' | 'delete') {
    // The server changes the saved course, so save first and then hold new saves.
    while (saving.current) await new Promise((resolve) => setTimeout(resolve, 50))
    if (pending.current) await flush()
    if (pending.current) throw Error('Could not save your latest changes. Reload and try again.')
    saving.current = true
    try {
      const data = await request('course', { action, book: id, rev: revision.current })
      revision.current = data.rev
      pending.current = undefined
      latest.current = persisted.current = data.workspace
      setRound(++restarts.current)
      setWorkspace(data.workspace)
    } finally {
      saving.current = false
      void flush()
    }
    setDialog(undefined)
    go(action === 'reset' ? 'Percorso' : 'Today')
  }
  const book = currentBook(workspace)
  useEffect(() => {
    if (!book) return
    if (book.mock && !book.mock.finished && screen !== 'Exam') navigate(address('Exam'), true)
    else if (hash.startsWith(lessonPrefix) && (!book.place || book.place.paused))
      navigate(address('Percorso'), true)
  }, [book, hash, screen, navigate])
  if (!workspace || !book) return <div className="loading">{error || 'Opening Folio…'}</div>
  function go(next: Screen) {
    setMenu(false)
    if (next !== 'Exam' && examRunning(latest.current)) return
    if (next !== screen) {
      // Save and exit leaves one paused screen to come back to.
      const place = currentBook(latest.current)?.place
      if (place?.paused && hash.startsWith(lessonPath(place.id))) navigate(address('Percorso'), true)
      navigate(address(next))
    }
    window.scrollTo({ top: 0 })
  }
  function start(activities: Activity[], minutes: number) {
    if (!activities.length) return
    const a = activities[0]
    const session: Session = {
      id: crypto.randomUUID(),
      day: today,
      activities,
      minutes,
      index: 0,
      stage: book!.course.attempts.some((x) => x.objectiveId === a.objectiveId) ? 'question' : 'learn',
      assisted: false,
      hint: false,
      answer: '',
      variant: book!.course.attempts.filter((x) => x.objectiveId === a.objectiveId && x.skill === a.skill)
        .length,
      retry: false,
      elapsed: 0,
      stepStarted: 0,
    }
    update({ session })
    go('Study')
  }
  const active = accounts.accounts[accounts.active]
  const close = () => setDialog(undefined)
  const actions: Actions = {
    book,
    update,
    saveStatus: savingChanges ? 'saving' : error ? 'error' : 'saved',
    today,
    go,
    start,
    resume: () => {
      if (book.place?.paused) update({ place: resumeBlock(book.place) })
      else if (book.session?.paused) update({ session: { ...book.session, paused: false } })
      go(book.course.guided ? 'Percorso' : 'Study')
    },
    source: setRef,
    history: () => setDialog('history'),
    edit: () => setDialog('edit'),
    add: () => setDialog('add'),
    create: () => setDialog('create'),
    settings: () => setDialog('settings'),
    ai: !!active?.sharing,
  }
  const mock = book.mock && (!book.mock.finished || screen === 'Exam')
  const prefix = lessonPath(book.place?.id ?? '')
  // The history can hold a screen that this course does not have.
  const shown = screen === 'Exam' ? 'Course' : screen === 'Study' && book.course.guided ? 'Percorso' : screen
  return (
    <>
      <header>
        <div className="site headerInner">
          <div className="leftHeader">
            <button className="brand" onClick={() => go('Today')} aria-label="Folio home">
              <Logo />
              Folio
            </button>
            <div className="picker" ref={picker}>
              <button className="pickerBtn" aria-expanded={menu} onClick={() => setMenu(!menu)}>
                <span>{book.course.name}</span>
                <ChevronDown size={16} />
              </button>
              {menu && (
                <div className="menu stack">
                  <TimeOfDayPhoto className="menuPhoto" />
                  {workspace.books.map((b) => (
                    <button
                      key={b.id}
                      className="spread"
                      onClick={() => {
                        commit({ ...workspace, current: b.id })
                        go('Today')
                      }}
                    >
                      <span>
                        {b.course.name}
                        {b.sample && <small>Sample course</small>}
                      </span>
                      {b.id === book.id && <Check size={17} />}
                    </button>
                  ))}
                  <hr />
                  <button
                    className="row"
                    onClick={() => {
                      setMenu(false)
                      actions.create()
                    }}
                  >
                    <Plus size={17} />
                    New course
                  </button>
                  <button
                    className="row"
                    onClick={() => {
                      setMenu(false)
                      actions.edit()
                    }}
                  >
                    <Settings2 size={17} />
                    Course settings
                  </button>
                </div>
              )}
            </div>
          </div>
          <nav aria-label="Main">
            {(Object.keys(nav) as (keyof typeof nav)[])
              .filter((label) => label !== 'Study' || !book.course.guided)
              .map((label) => {
                const Icon = nav[label]
                return (
                  <button
                    key={label}
                    aria-current={shown === label ? 'page' : undefined}
                    onClick={() => go(label)}
                  >
                    <Icon size={19} />
                    {label}
                  </button>
                )
              })}
          </nav>
          <div className="row rightHeader">
            <button className="icon" onClick={actions.settings} aria-label="Settings">
              <Cog size={21} />
            </button>
            <button className="avatar" aria-label="Account settings" onClick={actions.settings}>
              {active?.email?.[0]?.toUpperCase() || <UserRound size={20} />}
            </button>
          </div>
        </div>
      </header>
      <main className="site" key={book.id + round}>
        {error && (
          <div role="alert" className="spread">
            {error}
            <button
              className="link"
              onClick={() => {
                if (error.includes('Another tab')) location.reload()
                else void flush()
              }}
            >
              {error.includes('Another tab') ? 'Reload' : 'Retry'}
            </button>
          </div>
        )}
        {mock ? (
          <MockExam key={book.id + book.mock?.start} book={book} update={update} close={() => go('Course')} />
        ) : shown === 'Today' ? (
          book.course.guided ? (
            <PathToday {...actions} />
          ) : (
            <Today {...actions} />
          )
        ) : shown === 'Course' ? (
          <CoursePage {...actions} showMock={() => go('Exam')} />
        ) : shown === 'Statistiche' ? (
          <Statistics key={book.id} {...actions} />
        ) : shown === 'Percorso' ? (
          <PathPage
            {...actions}
            navigation={{
              step: hash.startsWith(prefix) ? hash.slice(prefix.length) : '',
              visit: (step, replace) => navigate(prefix + step, replace),
            }}
          />
        ) : (
          <Study {...actions} />
        )}
      </main>
      {dialog === 'settings' && (
        <Settings
          info={accounts}
          setInfo={setAccounts}
          notice={notice}
          close={() => {
            setNotice('')
            close()
          }}
        />
      )}
      {(dialog === 'create' || dialog === 'edit') && (
        <CourseForm
          actions={actions}
          create={dialog === 'create'}
          close={close}
          manage={manage}
          only={workspace.books.length === 1}
          save={(course) => {
            if (dialog === 'create') {
              const id = crypto.randomUUID()
              commit({ current: id, books: [...workspace.books, { id, course }] })
              go('Course')
            } else update({ course, time: undefined })
            close()
          }}
        />
      )}
      {dialog === 'history' && <History actions={actions} close={close} />}
      {dialog === 'add' && <AddMaterial actions={actions} close={close} />}
      {ref && (
        <ViewSource
          key={ref.sourceId + '-' + ref.page}
          actions={actions}
          initial={ref}
          close={() => setRef(undefined)}
        />
      )}
    </>
  )
}
