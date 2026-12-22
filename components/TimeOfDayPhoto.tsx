'use client'

import { useLayoutEffect, useState } from 'react'
import { timeOfDay } from '../lib/dates'

export function TimeOfDayPhoto({ className }: { className: string }) {
  const [period, setPeriod] = useState<ReturnType<typeof timeOfDay>>()
  // Select in the browser so a server in another time zone never requests the wrong photo.
  useLayoutEffect(() => {
    let timer: number
    function refresh() {
      window.clearTimeout(timer)
      const now = new Date()
      setPeriod(timeOfDay(now))
      const nextHour = new Date(now).setMinutes(60, 0, 0)
      timer = window.setTimeout(refresh, nextHour - now.getTime())
    }
    refresh()
    document.addEventListener('visibilitychange', refresh)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [])
  return <img className={className} data-period={period} src={period && `/hills/${period}.webp`} alt="" />
}
