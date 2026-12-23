import type { LessonContent } from './path-schema'
import type { PathPart } from './path'
import type { Ref } from './types'

export const colours = { yellow: 'Giallo', mint: 'Verde', blue: 'Azzurro', rose: 'Rosa' }
export type Colour = keyof typeof colours
export type Location =
  ({ surface: 'source' | 'pdf' } & Ref) | { surface: 'lesson'; partId: string; blockId: string }
export interface Anchor {
  location: Location
  revision: string
  start: number
  end: number
  quote: string
  prefix: string
  suffix: string
}
export interface Annotation {
  id: string
  anchor: Anchor
  label: string
  colour: Colour
  note: string
}
export interface Passage {
  key: string
  label: string
  location: Location
  text: string
  refs?: Ref[]
  partRefs?: Ref[]
  objectiveId?: string
}

// This fingerprint only detects edits. Always check the offsets, text and
// neighbours too and never fall back to the first match of a repeated quote.
function revision(text: string) {
  let hash = 2166136261
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619)
  return text.length + '-' + (hash >>> 0).toString(36)
}

export function anchorAt({ text, location }: Passage, start: number, end: number): Anchor {
  return {
    location,
    revision: revision(text),
    start,
    end,
    quote: text.slice(start, end),
    prefix: text.slice(Math.max(0, start - 32), start),
    suffix: text.slice(end, end + 32),
  }
}

export function samePassage(a: Location, b: Location) {
  if (a.surface === 'lesson')
    return b.surface === 'lesson' && a.partId === b.partId && a.blockId === b.blockId
  return b.surface !== 'lesson' && a.sourceId === b.sourceId && a.page === b.page
}

export function attached(anchor: Anchor, passage: Passage) {
  if (!samePassage(anchor.location, passage.location)) return false
  const { start, end } = anchor
  if (start < 0 || end < start || end > passage.text.length || (start === end && passage.text.trim()))
    return false
  const fresh = anchorAt(passage, start, end)
  return (
    fresh.revision === anchor.revision &&
    fresh.quote === anchor.quote &&
    fresh.prefix === anchor.prefix &&
    fresh.suffix === anchor.suffix
  )
}

// Mirror the visible text of Rich. Whitespace at paragraph boundaries and
// between runs in the PDF layer is handled by the offset mapping below.
const plain = (value: string) =>
  value
    .split('\n')
    .map((line) => line.replace(/^\s*[-•]\s+/, '').replace(/\*\*([^*]+)\*\*|\x60([^\x60]+)\x60/g, '$1$2'))
    .join('\n')

export function lessonPassages(part: PathPart, lesson: LessonContent): Passage[] {
  const partRefs = part.objectives.flatMap((o) => o.refs)
  const passage = (key: string, text: string, refs?: Ref[], objectiveId?: string): Passage => ({
    key,
    label:
      part.title +
      ' · ' +
      (key === 'summary'
        ? 'Riepilogo'
        : key === 'example'
          ? 'Esempio svolto'
          : 'Blocco ' + (Number(key) + 1)),
    location: { surface: 'lesson', partId: part.id, blockId: key },
    text,
    refs,
    partRefs,
    objectiveId,
  })
  const blocks = lesson.blocks.flatMap((block, i) => {
    if (block.type === 'check') return []
    if (block.type === 'figure')
      return [passage(String(i), block.title + '\n' + plain(block.caption), block.refs, block.objectiveId)]
    const title =
      block.type === 'definition'
        ? block.term
        : block.type === 'pitfall'
          ? 'Attenzione a non confonderti'
          : block.title
    const body =
      'text' in block
        ? [plain(block.text)]
        : block.type === 'code'
          ? [block.code]
          : block.type === 'table'
            ? [
                ...block.columns,
                ...block.rows.flatMap((row) => row.slice(0, block.columns.length).map(plain)),
              ]
            : block.type === 'flow'
              ? [...block.nodes.map((n) => n.label), ...block.edges.map((e) => e.label)]
              : [...block.actors.map((a) => a.label), ...block.messages.map((m) => m.text)]
    const text = [title, block.beyond && 'Oltre le slide', ...body].filter(Boolean).join('\n')
    return [passage(String(i), text, block.refs, block.objectiveId)]
  })
  const example = lesson.workedExample
  if (example)
    blocks.push(
      passage('example', example.title + '\n' + plain(example.text), example.refs, example.objectiveId),
    )
  return [...blocks, passage('summary', ['Da ricordare', ...lesson.summary.map(plain)].join('\n'))]
}

/** Return a reversible alignment, or fail closed for an unknown text layer.
 * PDF extraction can insert spaces, line breaks and join hyphenated words.
 * Offsets are UTF-16 code units, the same units used by DOM Range. */
export function alignText(text: string, rendered: string) {
  const original: number[] = []
  const visible: number[] = []
  let i = 0
  for (let j = 0; j < rendered.length; j++) {
    if (/\s/.test(rendered[j])) continue
    while (i < text.length && /\s/.test(text[i])) i++
    if (rendered[j] !== text[i]) {
      if (rendered[j] === '-' && /\p{Ll}/u.test(text[i - 1] ?? '') && /\p{Ll}/u.test(text[i] ?? '')) continue
      return
    }
    original.push(i++)
    visible.push(j)
  }
  if (text.slice(i).trim()) return
  const convert = (from: number[], to: number[], start: number, end: number) => {
    const first = from.findIndex((pos) => pos >= start)
    const last = from.findLastIndex((pos) => pos < end)
    if (first < 0 || last < first) return
    return { start: to[first], end: to[last] + 1 }
  }
  return {
    toText: (start: number, end: number) => convert(visible, original, start, end),
    toDom: (start: number, end: number) => convert(original, visible, start, end),
  }
}
