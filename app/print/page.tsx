import type { Metadata } from 'next'
import { headers } from 'next/headers'
import { notFound } from 'next/navigation'
import { HandoutView } from '../../components/Handout'
import { makeHandout, type Handout } from '../../lib/handout'
import { local } from '../../lib/local'

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> }

/** The layout behind each downloaded PDF. app/api/pdf prints it. */
async function read({ searchParams }: Props): Promise<Handout | undefined> {
  if (!local({ method: 'GET', headers: await headers() })) return
  const { book, module = [], exercises } = await searchParams
  if (typeof book !== 'string') return
  try {
    const handout = makeHandout(book, [module].flat(), exercises === '1')
    return handout.parts.length ? handout : undefined
  } catch {
    // The course may have been deleted.
  }
}
export async function generateMetadata(props: Props): Promise<Metadata> {
  return { title: (await read(props))?.title }
}
export default async function Page(props: Props) {
  const handout = await read(props)
  if (!handout) notFound()
  return <HandoutView {...handout} />
}
