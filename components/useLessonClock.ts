import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Actions } from '../lib/client'
import { checkpointSeconds, LessonClock, timePatch, type LessonKind } from '../lib/lesson-clock'

/** Display seconds locally. Use read() inside transitions so a delayed render can't lose time. */
export function useLessonClock({ book, update }: Actions, kind: LessonKind, active: boolean, until?: number) {
  const id = book[kind]?.id
  const saved = (kind === 'place' ? book.place?.seconds : book.session?.elapsed) ?? 0
  const key = 'folio-clock:' + book.id + ':' + kind
  const clock = useMemo(() => new LessonClock(0), [key, id])
  const last = useRef(saved)
  const [seconds, setSeconds] = useState(saved)
  // Throttled callbacks can arrive several minutes into a break. Stop the
  // monotonic interval at the wall boundary even when no tick fired then.
  const instant = useCallback(
    () => performance.now() - (until ? Math.max(0, Date.now() - until) : 0),
    [until],
  )
  const read = useCallback(() => Math.floor(clock.milliseconds(instant()) / 1000), [clock, instant])

  useLayoutEffect(() => {
    last.current = saved
    clock.reconcile(saved * 1000, instant(), !active)
    setSeconds(read())
  }, [active, clock, read, saved, instant])

  useLayoutEffect(() => {
    if (!id) return
    const remember = () => {
      try {
        sessionStorage.setItem(key, JSON.stringify({ id, ms: clock.milliseconds(instant()) }))
      } catch {}
    }
    if (!active) {
      remember()
      return
    }
    let timer: number | undefined
    const checkpoint = (seconds: number) => {
      last.current = seconds
      update((current) => timePatch(current, kind, id, seconds))
    }

    // A reload can beat a keepalive save. Restore just this lesson's duration,
    // never a timestamp that would count time away from the page.
    try {
      const snapshot = JSON.parse(sessionStorage.getItem(key) ?? 'null')
      if (snapshot?.id === id) clock.reconcile(snapshot.ms, instant())
    } catch {}
    if (read() > last.current) checkpoint(read())

    function tick() {
      const ms = clock.milliseconds(instant())
      const elapsed = Math.floor(ms / 1000)
      setSeconds(elapsed)
      if (elapsed - last.current >= checkpointSeconds) checkpoint(elapsed)
      timer = window.setTimeout(tick, Math.ceil(1000 - (ms % 1000)))
    }
    function hide() {
      if (timer === undefined) return
      window.clearTimeout(timer)
      timer = undefined
      clock.setRunning(false, instant())
      remember()
      checkpoint(read())
    }
    function visibility() {
      if (document.hidden) hide()
      else if (timer === undefined) {
        clock.setRunning(true, instant())
        tick()
      }
    }
    visibility()
    document.addEventListener('visibilitychange', visibility)
    window.addEventListener('pagehide', hide)
    window.addEventListener('pageshow', visibility)
    return () => {
      document.removeEventListener('visibilitychange', visibility)
      window.removeEventListener('pagehide', hide)
      window.removeEventListener('pageshow', visibility)
      hide()
    }
  }, [active, clock, id, key, kind, read, update, instant])

  return { seconds, read }
}
