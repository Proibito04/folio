import type { Metadata } from 'next'
import { themeScript } from '../lib/theme'
import '@fontsource-variable/dm-sans'
import '@fontsource-variable/newsreader'
import './styles.css'
export const metadata: Metadata = {
  title: 'Folio · Study planner',
  description: 'Plan, practise and review your course material.',
}
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    // The script below can add data-theme before React starts.
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body>{children}</body>
    </html>
  )
}
