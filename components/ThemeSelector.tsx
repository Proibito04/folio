import { useSyncExternalStore } from 'react'
import { Monitor, Moon, Sun } from 'lucide-react'
import { currentTheme, setTheme, watchTheme } from '../lib/theme'

const themes = [
  ['system', 'System', Monitor],
  ['light', 'Light', Sun],
  ['dark', 'Dark', Moon],
] as const

export function ThemeSelector() {
  const current = useSyncExternalStore(watchTheme, currentTheme, () => 'system')
  return (
    <div className="duration themes" role="group" aria-label="Theme">
      {themes.map(([theme, label, Icon]) => (
        <button key={theme} aria-pressed={current === theme} onClick={() => setTheme(theme)}>
          <Icon size={17} />
          {label}
        </button>
      ))}
    </div>
  )
}
