/** The choice on this device. Without a saved one, Folio follows the system. */
export type Theme = 'system' | 'light' | 'dark'
const key = 'folio-theme'

// Runs in <head> before the first paint, so a saved theme never flashes the other one.
// It keeps running in open tabs: a choice made in one of them reaches the rest.
export const themeScript = `(function(){var r=document.documentElement;function apply(){try{var t=localStorage.getItem('${key}');if(t==='light'||t==='dark')r.dataset.theme=t;else delete r.dataset.theme}catch(e){}}apply();addEventListener('storage',apply)})()`

const listeners = new Set<() => void>()
export function currentTheme(): Theme {
  const theme = document.documentElement.dataset.theme
  return theme === 'light' || theme === 'dark' ? theme : 'system'
}
export function setTheme(theme: Theme) {
  const { dataset } = document.documentElement
  if (theme === 'system') delete dataset.theme
  else dataset.theme = theme
  try {
    if (theme === 'system') localStorage.removeItem(key)
    else localStorage.setItem(key, theme)
  } catch {
    // Storage can be blocked. The choice still holds until the page is closed.
  }
  listeners.forEach((listener) => listener())
}
export function watchTheme(listener: () => void) {
  listeners.add(listener)
  window.addEventListener('storage', listener)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', listener)
  }
}
