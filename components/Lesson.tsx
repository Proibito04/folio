import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AlertTriangle, ArrowUpRight, BookMarked, FileText, Lightbulb } from 'lucide-react'
import type { Block, LessonContent, Slot } from '../lib/path-schema'
import type { Actions } from '../lib/client'
import { lessonPassages } from '../lib/annotations'
import { teachingPage } from '../lib/source-eligibility'
import type { PathPart } from '../lib/path'
import type { Handout } from '../lib/handout'
import type { Ref } from '../lib/types'
import { Annotatable } from './Annotations'
import styles from './Path.module.css'
import figureStyles from './Lesson.module.css'

/** Bold, code, paragraphs and lists. Anything else stays plain text. */
export function Rich({ text }: { text: string }) {
  const inline = (line: string) =>
    line
      .split(/(\*\*[^*]+\*\*|`[^`]+`)/g)
      .map((part, i) =>
        part.startsWith('**') && part.length > 4 ? (
          <strong key={i}>{part.slice(2, -2)}</strong>
        ) : part.startsWith('`') && part.length > 2 ? (
          <code key={i}>{part.slice(1, -1)}</code>
        ) : (
          <Fragment key={i}>{part}</Fragment>
        ),
      )
  const groups: { list: boolean; lines: string[] }[] = []
  for (const line of text.split('\n')) {
    const list = /^\s*[-•]\s+/.test(line)
    const last = groups.at(-1)
    if (!line.trim()) groups.push({ list: false, lines: [] })
    else if (last && last.list === list && last.lines.length) last.lines.push(line)
    else groups.push({ list, lines: [line] })
  }
  return (
    <>
      {groups
        .filter((g) => g.lines.length)
        .map((g, i) =>
          g.list ? (
            <ul key={i}>
              {g.lines.map((line, j) => (
                <li key={j}>{inline(line.replace(/^\s*[-•]\s+/, ''))}</li>
              ))}
            </ul>
          ) : (
            <p key={i}>
              {g.lines.map((line, j) => (
                <Fragment key={j}>
                  {j > 0 && <br />}
                  {inline(line)}
                </Fragment>
              ))}
            </p>
          ),
        )}
    </>
  )
}

function wrapText(text: string, max: number) {
  const lines: string[] = []
  for (const word of text.split(/\s+/)) {
    const last = lines.at(-1)
    if (last !== undefined && (last + ' ' + word).length <= max) lines[lines.length - 1] += ' ' + word
    else lines.push(word)
  }
  return lines
}
function Label({ lines, x, y, className }: { lines: string[]; x: number; y: number; className?: string }) {
  return (
    <text x={x} y={y - (lines.length - 1) * 9} textAnchor="middle" className={className}>
      {lines.map((line, i) => (
        <tspan key={i} x={x} dy={i ? 18 : 0} dominantBaseline="middle">
          {line}
        </tspan>
      ))}
    </text>
  )
}
const Arrow = ({ id }: { id: string }) => (
  <defs>
    <marker id={id} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto">
      <path d="M0 0L10 5L0 10z" className={styles.arrow} />
    </marker>
  </defs>
)

type FlowBlock = Extract<Block, { type: 'flow' }>
// Rows come from the longest path to each node, ignoring links that close a
// loop. Within a row, nodes sit close to the ones that lead to them.
export function layoutFlow({ nodes, edges }: Pick<FlowBlock, 'nodes' | 'edges'>) {
  const out = new Map(nodes.map((n) => [n.id, edges.filter((e) => e.from === n.id && e.to !== n.id)]))
  const loops = new Set<FlowBlock['edges'][number]>(edges.filter((e) => e.from === e.to))
  const state = new Map<string, 'open' | 'done'>()
  const order: string[] = []
  function visit(id: string) {
    state.set(id, 'open')
    for (const edge of out.get(id)!) {
      if (state.get(edge.to) === 'open') loops.add(edge)
      else if (!state.has(edge.to)) visit(edge.to)
    }
    state.set(id, 'done')
    order.unshift(id)
  }
  const roots = nodes.filter((n) => !edges.some((e) => e.to === n.id && e.from !== n.id))
  for (const n of [...roots, ...nodes]) if (!state.has(n.id)) visit(n.id)
  const rank = new Map(nodes.map((n) => [n.id, 0]))
  for (const id of order)
    for (const edge of out.get(id)!)
      if (!loops.has(edge)) rank.set(edge.to, Math.max(rank.get(edge.to)!, rank.get(id)! + 1))
  const rows: string[][] = []
  for (const n of nodes) (rows[rank.get(n.id)!] ??= []).push(n.id)
  const place = new Map<string, number>()
  rows.forEach((row) => {
    const center = (id: string) => {
      const parents = edges.filter((e) => e.to === id && !loops.has(e)).map((e) => place.get(e.from) ?? 0)
      return parents.length ? parents.reduce((a, b) => a + b, 0) / parents.length : 0
    }
    const centers = new Map(row.map((id) => [id, center(id)]))
    row.sort((a, b) => centers.get(a)! - centers.get(b)!)
    row.forEach((id, i) => place.set(id, i - (row.length - 1) / 2))
  })
  return { rows, rank, place, loops }
}

function Flow({ block, id }: { block: FlowBlock; id: string }) {
  const { rows, rank, place, loops } = layoutFlow(block)
  const boxWidth = 176
  const text = new Map(block.nodes.map((n) => [n.id, wrapText(n.label, 22)]))
  const height = (n: string) => 28 + text.get(n)!.length * 18
  const gap = block.edges.some((e) => e.label) ? 62 : 42
  const tops: number[] = []
  rows.forEach((row, i) => {
    tops[i] = i ? tops[i - 1] + Math.max(...rows[i - 1].map(height)) + gap : 6
  })
  const widest = Math.max(...rows.map((r) => r.length))
  // Longer links and loops run along the sides, clear of the boxes between.
  const outer = (e: FlowBlock['edges'][number]) => loops.has(e) || rank.get(e.to)! - rank.get(e.from)! > 1
  const side = !block.edges.some(outer) ? 8 : block.edges.some((e) => outer(e) && e.label) ? 104 : 56
  const width = widest * (boxWidth + 26) - 26 + side * 2
  const total = tops.at(-1)! + Math.max(...rows.at(-1)!.map(height)) + 6
  const x = (n: string) => width / 2 + place.get(n)! * (boxWidth + 26)
  const y = (n: string) => tops[rank.get(n)!] + (Math.max(...rows[rank.get(n)!].map(height)) - height(n)) / 2
  let lane = 0
  const lines = block.edges.map((e) => {
    if (!outer(e)) {
      const leaving = block.edges.filter((o) => o.from === e.from && !loops.has(o))
      const arriving = block.edges.filter((o) => o.to === e.to && !loops.has(o))
      const spread = (list: typeof leaving, other: 'from' | 'to') => {
        const sorted = [...list].sort((a, b) => x(a[other]) - x(b[other]))
        return (sorted.indexOf(e) - (list.length - 1) / 2) * Math.min(34, 130 / list.length)
      }
      const x1 = x(e.from) + spread(leaving, 'to')
      const x2 = x(e.to) + spread(arriving, 'from')
      const y1 = y(e.from) + height(e.from)
      const y2 = y(e.to)
      const middle = (y1 + y2) / 2
      return {
        e,
        d: `M${x1} ${y1}C${x1} ${middle} ${x2} ${middle} ${x2} ${y2}`,
        tx: (x1 + x2) / 2,
        ty: middle,
      }
    }
    const lean = place.get(e.from)! + place.get(e.to)!
    const sign = lean > 0 || (!lean && lane++ % 2 === 0) ? 1 : -1
    const y1 = y(e.from) + height(e.from) / 2
    const y2 = y(e.to) + height(e.to) / 2 + (e.from === e.to ? 12 : 0)
    const x1 = x(e.from) + (sign * boxWidth) / 2
    const x2 = x(e.to) + (sign * boxWidth) / 2
    // Choose the control points so that the curve peaks inside the margin.
    const peak = sign > 0 ? width - side / 2 : side / 2
    const pull = (8 * peak - x1 - x2) / 6
    return {
      e,
      d: `M${x1} ${y1}C${pull} ${y1} ${pull} ${y2} ${x2} ${y2}`,
      tx: peak,
      ty: (y1 + y2) / 2,
    }
  })
  const label = (n: string) => block.nodes.find((o) => o.id === n)!.label
  return (
    <div className={styles.diagram}>
      <svg
        viewBox={`0 0 ${width} ${total}`}
        style={{ width, minWidth: Math.min(width, 300 + (widest - 1) * 110) }}
        role="img"
        aria-label={
          block.title +
          '. ' +
          block.edges
            .map((e) => label(e.from) + ' → ' + label(e.to) + (e.label ? ' (' + e.label + ')' : ''))
            .join('. ')
        }
      >
        <Arrow id={id} />
        {lines.map(({ e, d }, i) => (
          <path
            key={i}
            d={d}
            className={loops.has(e) ? styles.loop : styles.edge}
            markerEnd={`url(#${id})`}
          />
        ))}
        {block.nodes.map((n) => (
          <g key={n.id}>
            <rect
              x={x(n.id) - boxWidth / 2}
              y={y(n.id)}
              width={boxWidth}
              height={height(n.id)}
              rx={12}
              className={styles.node}
            />
            <Label lines={text.get(n.id)!} x={x(n.id)} y={y(n.id) + height(n.id) / 2} />
          </g>
        ))}
        {lines.map(
          ({ e, tx, ty }, i) =>
            e.label && (
              <Label
                key={i}
                lines={wrapText(e.label, outer(e) ? 13 : 18)}
                x={tx}
                y={ty}
                className={styles.edgeLabel}
              />
            ),
        )}
      </svg>
    </div>
  )
}

function Sequence({ block, id }: { block: Extract<Block, { type: 'sequence' }>; id: string }) {
  const column = Math.max(170, 440 / block.actors.length)
  const width = column * block.actors.length
  const x = (actor: string) => (block.actors.findIndex((a) => a.id === actor) + 0.5) * column
  let y = 62
  const rows = block.messages.map((m) => {
    const distance = Math.max(1, Math.abs(x(m.from) - x(m.to)) / column)
    const lines = wrapText(m.text, Math.floor((distance * column) / 8.4))
    y += lines.length * 18 + 24
    return { m, lines, y }
  })
  const label = (n: string) => block.actors.find((a) => a.id === n)!.label
  return (
    <div className={styles.diagram}>
      <svg
        viewBox={`0 0 ${width} ${y + 26}`}
        style={{ width, minWidth: width * 0.8 }}
        role="img"
        aria-label={
          block.title +
          '. ' +
          block.messages.map((m) => label(m.from) + ' → ' + label(m.to) + ': ' + m.text).join('. ')
        }
      >
        <Arrow id={id} />
        {block.actors.map((a) => (
          <g key={a.id}>
            <line x1={x(a.id)} x2={x(a.id)} y1={46} y2={y + 20} className={styles.lifeline} />
            <rect x={x(a.id) - 74} y={4} width={148} height={44} rx={12} className={styles.node} />
            <Label lines={wrapText(a.label, 18)} x={x(a.id)} y={26} />
          </g>
        ))}
        {rows.map(({ m, lines, y }, i) => {
          const self = m.from === m.to
          const x1 = x(m.from)
          const x2 = x(m.to)
          return (
            <g key={i}>
              <path
                d={self ? `M${x1} ${y - 8}h34v14h-30` : `M${x1} ${y}H${x2 + (x2 > x1 ? -2 : 2)}`}
                className={styles.edge}
                markerEnd={`url(#${id})`}
              />
              <Label
                lines={lines}
                x={(x1 + x2) / 2}
                y={y - 14 - (lines.length - 1) * 9 - (self ? 8 : 0)}
                className={styles.edgeLabel}
              />
            </g>
          )
        })}
      </svg>
    </div>
  )
}

type FigureBlock = Extract<Block, { type: 'figure' }>

/** Use the same pixels the model saw, including vector drawings and their labels. */
function PageCrop({ url, box }: { url: string; box: FigureBlock['box'] }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [status, setStatus] = useState('Carico la figura…')
  const [left, top, right, bottom] = box
  useEffect(() => {
    const image = new Image()
    const unavailable = () => setStatus('Anteprima non disponibile')
    image.onerror = unavailable
    image.onload = () => {
      const target = canvas.current
      const ctx = target?.getContext('2d')
      if (!target || !ctx) return unavailable()
      const x = image.naturalWidth / 1000
      const y = image.naturalHeight / 1000
      const width = (right - left) * x
      const height = (bottom - top) * y
      target.width = Math.max(1, Math.round(width))
      target.height = Math.max(1, Math.round(height))
      ctx.drawImage(image, left * x, top * y, width, height, 0, 0, target.width, target.height)
      setStatus('')
    }
    image.src = url
    return () => {
      image.onload = image.onerror = null
    }
  }, [url, left, top, right, bottom])
  return (
    <>
      {status && <span className="small muted">{status}</span>}
      <canvas ref={canvas} hidden={!!status} aria-hidden="true" />
    </>
  )
}

const pageImage = (book: string, ref: Ref) =>
  '/api/path/image?' + new URLSearchParams({ book, source: ref.sourceId, page: String(ref.page) })

/** What a lesson needs on paper, where nothing can be opened or loaded later. */
export type Printed = Pick<Handout, 'book' | 'pages'>

/** Paper is laid out before any script runs, so the browser crops the page itself. */
function PrintedFigure({ block, printed }: { block: FigureBlock; printed: Printed }) {
  const ref = block.refs?.[0]
  const name = ref && printed.pages[ref.sourceId + ':' + ref.page]
  if (!ref || !name) return <span className="small muted">Figura non disponibile</span>
  const [left, top, right, bottom] = block.box
  const inset = [top, 1000 - right, 1000 - bottom, left].map((n) => n / 10 + '%').join(' ')
  return (
    <div className={figureStyles.printed}>
      <img src={pageImage(printed.book, ref)} alt="" style={{ objectViewBox: `inset(${inset})` }} />
      <span className={figureStyles.source}>
        {name} · p. {ref.page}
      </span>
    </div>
  )
}

function LessonFigure({
  block,
  index,
  actions,
  printed,
}: {
  block: FigureBlock
  index: number
  actions?: Actions
  printed?: Printed
}) {
  const ref = block.refs?.[0]
  const source = actions && ref && teachingPage(actions.book.course, ref)?.source
  return (
    <figure className={figureStyles.figure}>
      {printed ? (
        <PrintedFigure block={block} printed={printed} />
      ) : actions && ref && source ? (
        <button
          type="button"
          onClick={() => actions.source(ref)}
          aria-label={`Apri ${source.name} a pagina ${ref.page}`}
        >
          <PageCrop url={pageImage(actions.book.id, ref)} box={block.box} />
          <span className={figureStyles.source}>
            <FileText size={14} />
            {source.name} · p. {ref.page}
            <ArrowUpRight size={14} />
          </span>
        </button>
      ) : (
        <span className="small muted">Figura non disponibile</span>
      )}
      <figcaption data-passage={index}>
        <strong>{block.title}</strong>
        <Rich text={block.caption} />
      </figcaption>
    </figure>
  )
}

/** Folded on screen and always open on paper, where its label stays with what follows. */
function Extra({
  title,
  open,
  printed,
  children,
}: {
  title: string
  open?: boolean
  printed?: Printed
  children: ReactNode
}) {
  return printed ? (
    <div className={figureStyles.extra}>
      <small>{title}</small>
      {children}
    </div>
  ) : (
    <details open={open}>
      <summary>{title}</summary>
      {children}
    </details>
  )
}

const Beyond = ({ block }: { block: { beyond?: boolean } }) =>
  block.beyond ? (
    <span
      className={styles.beyond}
      title="Aggiunto dall’IA per spiegare meglio: non è nel materiale del corso"
    >
      Oltre le slide
    </span>
  ) : null

export function LessonView({
  lesson,
  actions,
  optionalBlocks,
  showExample = false,
  part,
  id,
  check,
  theoryFor,
  printed,
}: {
  lesson: LessonContent
  actions?: Actions
  optionalBlocks?: Set<number>
  showExample?: boolean
  part?: PathPart
  id: string
  check?: (slot: Slot) => ReactNode
  /** Read-only reference for a single exercise objective. */
  theoryFor?: string
  printed?: Printed
}) {
  const passages = useMemo(
    () => (part && !theoryFor ? lessonPassages(part, lesson) : []),
    [part, lesson, theoryFor],
  )
  // Older lessons have no per-block objectives. Keep their shared passages available.
  const relevant = (block: { objectiveId?: string }) =>
    !theoryFor || !block.objectiveId || block.objectiveId === theoryFor
  const summary = (
    <section className={styles.summary} data-passage="summary">
      <strong>Da ricordare</strong>
      <ul>
        {lesson.summary.map((s, i) => (
          <li key={i}>
            <Rich text={s} />
          </li>
        ))}
      </ul>
    </section>
  )
  const content = (
    <div className={styles.lesson}>
      {theoryFor && part?.objectives.length === 1 && summary}
      {lesson.blocks
        .map((block, i) => {
          const key = id + '-' + i
          if (block.type === 'check') return check && <Fragment key={key}>{check(block.slot)}</Fragment>
          if (!relevant(block)) return null
          if (block.type === 'figure')
            return <LessonFigure key={key} block={block} index={i} actions={actions} printed={printed} />
          if (block.type === 'text')
            return (
              <section key={key} data-passage={i}>
                {block.title && <h2>{block.title}</h2>}
                <Beyond block={block} />
                <Rich text={block.text} />
              </section>
            )
          if (block.type === 'definition')
            return (
              <section key={key} data-passage={i} className={styles.definition}>
                <div className="spread wrap">
                  <strong className="row">
                    <BookMarked size={17} />
                    {block.term}
                  </strong>
                  <Beyond block={block} />
                </div>
                <Rich text={block.text} />
              </section>
            )
          if (block.type === 'example' || block.type === 'pitfall')
            return (
              <section
                key={key}
                data-passage={i}
                className={block.type === 'example' ? styles.example : styles.pitfall}
              >
                <div className="spread wrap">
                  <strong className="row">
                    {block.type === 'example' ? <Lightbulb size={18} /> : <AlertTriangle size={18} />}
                    {block.type === 'example' ? block.title : 'Attenzione a non confonderti'}
                  </strong>
                  <Beyond block={block} />
                </div>
                <Rich text={block.text} />
              </section>
            )
          return (
            <figure key={key} data-passage={i}>
              <figcaption className="spread wrap">
                <strong>{block.title}</strong>
                <Beyond block={block} />
              </figcaption>
              {block.type === 'table' ? (
                <div className={styles.table}>
                  <table>
                    <thead>
                      <tr>
                        {block.columns.map((c, j) => (
                          <th key={j}>{c}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {block.rows.map((row, j) => (
                        <tr key={j}>
                          {block.columns.map((_, k) => (
                            <td key={k}>
                              <Rich text={row[k] ?? ''} />
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : block.type === 'code' ? (
                <pre>{block.code}</pre>
              ) : block.type === 'flow' ? (
                <Flow block={block} id={key} />
              ) : (
                <Sequence block={block} id={key} />
              )}
            </figure>
          )
        })
        .map((node, i) =>
          node && optionalBlocks?.has(i) ? (
            <Extra key={id + '-' + i} title="Approfondisci · facoltativo" printed={printed}>
              {node}
            </Extra>
          ) : (
            node
          ),
        )}
      {lesson.workedExample && relevant(lesson.workedExample) && (
        <Extra title="Esempio svolto · facoltativo" open={showExample} printed={printed}>
          <section className={styles.example} data-passage="example">
            <strong>{lesson.workedExample.title}</strong>
            <Rich text={lesson.workedExample.text} />
          </section>
        </Extra>
      )}
      {!theoryFor && summary}
    </div>
  )
  return actions && part && !theoryFor ? (
    <Annotatable actions={actions} passages={passages}>
      {content}
    </Annotatable>
  ) : (
    content
  )
}
