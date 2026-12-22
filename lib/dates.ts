export function localDay(date = new Date()) {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000)
  return local.toISOString().slice(0, 10)
}
export function timeOfDay(date: Date) {
  const hour = date.getHours()
  if (hour < 6 || hour >= 22) return 'night'
  if (hour < 12) return 'morning'
  if (hour < 18) return 'afternoon'
  return 'evening'
}
export function shift(day: string, by: number) {
  const date = new Date(day + 'T12:00:00Z')
  date.setUTCDate(date.getUTCDate() + by)
  return date.toISOString().slice(0, 10)
}
export function formatDate(day: string, long = false) {
  return new Date(day + 'T12:00:00').toLocaleDateString(
    'en-US',
    long
      ? { weekday: 'long', month: 'long', day: 'numeric' }
      : { month: 'short', day: 'numeric', year: 'numeric' },
  )
}
export function clock(seconds: number) {
  return [Math.floor(seconds / 60), Math.floor(seconds % 60)].map((n) => String(n).padStart(2, '0')).join(':')
}
