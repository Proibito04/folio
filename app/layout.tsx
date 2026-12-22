import type { Metadata } from 'next'
import '@fontsource-variable/dm-sans'
import '@fontsource-variable/newsreader'
import './styles.css'
export const metadata: Metadata = {
  title: 'Folio · Study planner',
  description: 'Plan, practise and review your course material.',
}
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  )
}
