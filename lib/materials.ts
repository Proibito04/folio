import type { Course, ExamQuestion, Objective, Page, Ref, Source } from './types'

type SourceInput = Pick<Source, 'name' | 'kind' | 'pages' | 'examId' | 'heldOut' | 'pdf'>
export type Suggestion = { title: string; chapter: string; page: number; description?: string }

const normalize = (text: string) => text.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim()
const content = (page: Page) => [page.text, page.details].filter(Boolean).join('\n').trim()
const isSupport = (source: Source) => source.kind === 'notes' || source.kind === 'solution'
const isQuestionSource = (source: Source) => ['exam', 'practice', 'recalled'].includes(source.kind)
const readable = (page: Page) => (!page.needsAttention || page.details?.trim()) && !!content(page)

// PDFs keep the characters of Wingdings and Symbol fonts as private codes. In
// slides they are bullets, arrows and operators, not text that failed to decode.
const symbols: Record<string, string> = {
  '\uF020': ' ',
  '\uF024': '∃',
  '\uF04A': '☺',
  '\uF04C': '☹',
  '\uF06E': '•',
  '\uF0A1': '•',
  '\uF0A3': '≤',
  '\uF0A7': '•',
  '\uF0AE': '→',
  '\uF0B3': '≥',
  '\uF0B4': '×',
  '\uF0B5': '∝',
  '\uF0B7': '•',
  '\uF0B9': '≠',
  '\uF0C5': '⊕',
  '\uF0D8': '•',
  '\uF0DE': '⇒',
  '\uF0E0': '→',
}
export function readSymbols(text: string): string {
  return text
    .replace(/[\uF000-\uF0FF]/g, (code) => symbols[code] ?? code)
    .replace(/^[ \t]*•[ \t]*\n(?=[^\n•])/gm, '• ')
}

export function inspectPage(page: Page, visual = false): Page {
  const text = readSymbols(page.text).trim()
  const words = text.match(/[\p{L}\p{N}]+/gu) || []
  const damaged = text.match(/[\uFFFD\u0000-\u0008\u000E-\u001F\uE000-\uF8FF]/g)?.length || 0
  let reason = ''
  if (!words.some((word) => /\p{L}/u.test(word))) {
    reason = 'No readable text. Add a transcription of the relevant material.'
  } else if (
    // One unknown symbol does not make a whole slide unreadable.
    (damaged > 0 && damaged >= words.length / 10) ||
    (words.length >= 12 && words.filter((word) => word.length === 1).length > words.length * 0.8)
  ) {
    reason = 'Some text could not be decoded. Check the original and supply the missing text.'
  } else if (
    /(?:\b(?:diagram|figure|graph|chart|image|picture|topology|table|figura|grafico|schema|tabella)\s+(?:above|below|shown|given|following|[0-9]|seguente|sottostante)|\b(?:this|the|following|given|below|attached|quest[oa]|seguente)\s+(?:network\s+)?(?:diagram|figure|graph|chart|image|picture|topology|figura|grafico|schema)\b|\bas shown\b|\bcome (?:in figura|mostrato)\b)/i.test(
      text,
    ) ||
    (visual && words.length < 20)
  ) {
    reason = 'A diagram may carry essential information. Describe it or confirm the text is complete.'
  } else if (words.length < 4 && text.length < 24) {
    reason = 'Very little text was extracted. Add context from the page before studying it.'
  }
  return reason ? { ...page, needsAttention: true, reason } : page
}

export function textPages(text: string): Page[] {
  return text
    .replace(/\r\n?/g, '\n')
    .split(/\n(?:[ \t]*\n)+/u)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
    .map((paragraph, index) => inspectPage({ number: index + 1, text: paragraph }))
}

// Keep a search key separate from the display text. A slide headed "Defense
// in depth" can then match "Explain defence-in-depth" on a syllabus.
const skip = new Set(
  (
    'the a an of from to by about and or between is are for in on as with this that how what why when which who ' +
    'understand know explain describe define identify classify outline contrast compare distinguish evaluate analyze analyse ' +
    'apply summarize demonstrate discuss concept concepts principle principles chapter topic key basic use using ' +
    'il la le lo un una gli di della delle dei del da e in per come che definire spiegare descrivere'
  ).split(' '),
)

export function terms(text: string): string[] {
  const tokens = normalize(text).match(/[\p{L}\p{N}]+/gu) || []
  return [
    ...new Set(
      tokens
        .filter((word) => word.length > 1 && !skip.has(word))
        .map((word) =>
          word
            .replace(/^defence$/, 'defense')
            .replace(/ies$/, 'y')
            .replace(/([^sui])s$/, '$1'),
        ),
    ),
  ]
}

const key = (text: string) => terms(text).join(' ') || normalize(text)
export function matches(titleTerms: string[], passage: Set<string>): boolean {
  if (!titleTerms.length) return false
  const hits = titleTerms.filter((term) => passage.has(term)).length
  return hits === titleTerms.length || (hits >= 2 && hits >= titleTerms.length * 0.65)
}

const listMark = /^(?:[-*•▪‣–◦]+|\d+(?:\.\d+)*[.)]?|\([a-z0-9]+\))\s+/i
const chapterLine = /^(?:(?:chapter|unit|module|part|capitolo|modulo)\s+[\divxlc]+\b|#{1,2}\s+)/i
const action =
  /^(?:explain|describe|compare|apply|analy[sz]e|evaluate|calculate|design|write|identify|define|outline|discuss|demonstrate|classify|distinguish|contrast|justify|prove|solve|derive|implement|summari[sz]e|study|assess|spiegare|descrivere|definire)\b/i
const question = /^(?:what|why|how|when|where|who|which|perché|cosa|come|quando|dove|chi|quale)\b/i
/** Slides that hold no topic of their own. */
const filler =
  /^(?:agenda|outline|summary|bibliography|references|contents|questions|thank(?:s| you)|bibliografia|riferimenti|sommario|indice|domande|grazie)\b[^\p{L}]*(?:\(.*\))?$/iu
const credit = /^(?:©|\(c\)\s|copyright\b)/i
const cleanLine = (line: string) =>
  line
    .trim()
    .replace(listMark, '')
    .replace(/^(?:slide|page)\s+\d+\s*[:–—-]?\s+/i, '')
    .replace(/^#+\s*|[.:;\s]+$|\s*\((?:\d+\s*\/\s*\d+|[IVX]+)\)$/g, '')
    .trim()

function phrase(text: string): string {
  const first = cleanLine(text)
    .split(/[\n;?!]|\.\s|:\s| [–—-] /, 1)[0]
    .replace(/^(?:students? (?:should|will) be able to|understand|know|learn about)\s+/i, '')
  const subject = first.split(
    /\s+(?:is|are|means?|refers?|consists?|states?|requires?|limits?|protects?|ensures?|involves?|describes?|uses?|restricts?|prevents?|allows?|controls?|grants?|must|should|can|provides?|transforms?|stores?|transports?|helps?|converts?|filters?|contains?|produces?|creates?|explains?|defines?|serves?|divides?|occurs?|changes?|maintains?|gives?|permits?|checks?|includes?|improves?|relies|builds?|translates?|combines?|holds?|returns?|happens?|determines?|verifies|measures?|works?|reduces?|increases?|è|sono|consiste|indica)\s+/i,
    1,
  )[0]
  const label = action.test(first) || question.test(first) || subject.length < 2 ? first : subject
  return label.split(/\s+/).slice(0, 12).join(' ').slice(0, 105).trim()
}

function objectiveTitle(line: string): string {
  const label = phrase(line)
  if (!label || !/\p{L}/u.test(label)) return ''
  return action.test(label) || question.test(label)
    ? label
    : 'Explain ' + label.replace(/^(A|An|The)\b/, (article) => article.toLowerCase())
}

function fallbackSuggestions(source: Source, skipPages: Set<number>): Suggestion[] {
  const suggestions: Suggestion[] = []
  let chapter = source.name.replace(/\.pdf$/i, '').replace(/_/g, ' ')
  const headers = new Map<string, number>()
  if (source.pdf) {
    for (const page of source.pages) {
      const top = cleanLine(page.text.split('\n', 1)[0])
      headers.set(top, (headers.get(top) || 0) + 1)
    }
  }
  for (const page of source.pages) {
    const lines = content(page)
      .split(/\n/)
      .map((line) => line.trim())
      .filter((line) => line && !credit.test(line))
    if (skipPages.has(page.number) || !lines.length) continue
    // Ignore deck titles repeated at the top of most slides.
    if (lines.length > 1 && (headers.get(cleanLine(lines[0])) || 0) > Math.max(2, source.pages.length / 2))
      lines.shift()
    if (source.pdf && source.kind !== 'syllabus' && filler.test(cleanLine(lines[0]))) continue
    for (const line of lines) {
      if (chapterLine.test(line)) {
        chapter = line.replace(/^#+\s*/, '')
        continue
      }
      if (
        /^(?:syllabus|course outline|learning objectives?|topics|contents?|programma|obiettivi|slide \d+|page \d+)[:. ]*$/i.test(
          line,
        )
      )
        continue
      const topics =
        source.kind === 'syllabus'
          ? line.replace(/^(?:syllabus|topics|learning objectives):\s*/i, '').split(/\s*[;•▪]\s*/)
          : [line]
      for (const topic of topics) {
        const title = objectiveTitle(topic)
        if (title) suggestions.push({ title, chapter, page: page.number })
      }
      // A single slide or paragraph usually explains one concept. A syllabus
      // is a list of objectives, often with multiple items on the same page.
      if (source.kind !== 'syllabus' && suggestions.at(-1)?.page === page.number) break
    }
  }
  return suggestions
}

function withRef(objective: Objective, ref: Ref): Objective {
  if (objective.refs.some((old) => old.page === ref.page && old.sourceId === ref.sourceId)) return objective
  return { ...objective, refs: [...objective.refs, ref] }
}

function addObjectives(course: Course, source: Source, suggestions: Suggestion[]): Objective[] {
  const objectives = [...course.objectives]
  const valid = suggestions.filter(
    (s) => s.title?.trim() && source.pages.some((p) => p.number === s.page && readable(p)),
  )
  const candidates = [...valid, ...fallbackSuggestions(source, new Set(valid.map((s) => s.page)))].sort(
    (a, b) => a.page - b.page,
  )
  const byTitle = new Map(objectives.map((obj, index) => [key(obj.title), index]))
  for (const { title, chapter, page, description } of candidates) {
    const ref = { sourceId: source.id, page }
    const match = byTitle.get(key(title))
    if (match !== undefined) {
      const obj = withRef(objectives[match], ref)
      objectives[match] = source.kind === 'syllabus' && chapter ? { ...obj, chapter } : obj
    } else {
      byTitle.set(key(title), objectives.length)
      objectives.push({
        id: crypto.randomUUID(),
        title: title.trim(),
        chapter: chapter?.trim() || source.name,
        minutes: 5,
        refs: [ref],
        prerequisites: [],
        description: description?.trim(),
        bothSkills:
          /\b(?:apply|calculate|design|write|solve|derive|implement|demonstrate)\b/i.test(title) || undefined,
      })
    }
  }

  // A single note can support several syllabus entries. Add these references
  // only at import time so subsequent manual removals are respected.
  const syllabusIds = new Set(
    [...course.sources, source].filter((s) => s.kind === 'syllabus').map((s) => s.id),
  )
  const notes =
    source.kind === 'syllabus' ? course.sources.filter((s) => isSupport(s) && !s.heldOut) : [source]
  const passages = notes.flatMap((note) =>
    note.pages.map((page) => ({
      ref: { sourceId: note.id, page: page.number },
      terms: new Set(terms(content(page))),
    })),
  )
  return objectives.map((obj) => {
    if (!obj.refs.some((ref) => syllabusIds.has(ref.sourceId))) return obj
    const title = terms(obj.title)
    for (const passage of passages) {
      if (matches(title, passage.terms)) obj = withRef(obj, passage.ref)
    }
    return obj
  })
}

const questionNumber =
  /^(?:(?:question|q|exercise|problem|domanda|quesito|esercizio)\s*\.?\s*\d+[a-z]?\b[.:)-]?|\d+[.)\]:]|\(\d+\))\s*/i
const pointsField =
  /(?:\b(\d+(?:[.,]\d+)?)\s*(?:points?|pts?|marks?|punt[io])\b|\b(?:points?|pts?|marks?|punt[io])\s*[:=]\s*(\d+(?:[.,]\d+)?)|\[(\d+(?:[.,]\d+)?)\])/i

function questionLines(text: string): string[] {
  const lines = text
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean)
  const numbered = lines.some((line) => questionNumber.test(line))
  const questions: string[] = []
  for (const line of lines) {
    const previous = questions.at(-1)
    const option = /^\(?[a-e][.)]\s/i.test(line)
    const next = /\?\s*(?:[[(].+[\])])?$/.test(previous || '') && !option
    if (questionNumber.test(line) || (!numbered && (!previous || next))) {
      questions.push(line)
    } else if (previous) questions[questions.length - 1] += '\n' + line
  }
  return questions
}

function taskType(text: string): string {
  if (
    /\b(?:multiple choice|choose (?:one|the)|select (?:one|all)|scelta multipla)\b|\bA[.)]\s[\s\S]*\bB[.)]\s/i.test(
      text,
    )
  )
    return 'Multiple choice'
  if (/\b(?:true (?:or )?false|true\s*\/\s*false|vero o falso)\b/i.test(text)) return 'True or false'
  if (/\b(?:calculate|compute|determine the number|derive|solve|how many|calcolare|calcola)\b/i.test(text))
    return 'Calculate'
  if (/\b(?:compare|contrast|distinguish|differences?|differentiate|confronta|differenza)\b/i.test(text))
    return 'Compare'
  if (/\b(?:design|write|propose|construct|implement|draw|create|progettare|scrivere)\b/i.test(text))
    return 'Design'
  if (/\b(?:apply|evaluate|suppose|imagine|given|case|scenario|assume|correct|applicare)\b/i.test(text))
    return 'Apply'
  return 'Explain'
}

function extractQuestions(source: Source, topics: { obj: Objective; tokens: string[] }[]): ExamQuestion[] {
  return source.pages.flatMap((page) =>
    questionLines(page.text.trim() || page.details || '').map((text) => {
      const field = text.match(pointsField)
      const points = field && Number((field[1] || field[2] || field[3]).replace(',', '.'))
      const prompt = text
        .replace(questionNumber, '')
        .replace(pointsField, '')
        .replace(/[()[\]]/g, ' ')
        .trim()
      const tokens = new Set(terms(prompt + ' ' + (page.details || '')))
      const matched = source.heldOut
        ? []
        : topics
            .filter(
              (topic) =>
                matches(topic.tokens, tokens) ||
                topic.obj.refs.some((ref) => ref.sourceId === source.id && ref.page === page.number),
            )
            .map((topic) => topic.obj)
      const label = prompt
        .replace(action, '')
        .trim()
        .replace(/^(?:what|how|why)\s+(?:is|are|does|do)\s+/i, '')
      return {
        text,
        page: page.number,
        task: taskType(text),
        ...(points != null ? { points } : {}),
        topic: source.heldOut
          ? ''
          : matched.map((obj) => obj.title).join(', ') || phrase(label) || 'Unmatched question',
        objectiveIds: matched.map((obj) => obj.id),
      }
    }),
  )
}

// Recalculate derived fields from the edited course, never re-creating deleted
// objectives. Missing or held-out pages cannot become evidence for grading.
export function reconcile(course: Course): Course {
  const active = course.sources.filter((source) => !source.heldOut)
  const hasScope = active.some((source) => source.kind === 'syllabus')
  const sourcesById = new Map(active.map((source) => [source.id, source]))
  const ids = new Set(course.objectives.map((obj) => obj.id))
  const topics = course.objectives.map((obj) => ({ obj, tokens: terms(obj.title) }))
  const applied = new Set<string>()
  const sources = course.sources.map((source) => {
    if (!isQuestionSource(source)) return source
    const questions =
      source.sample && !source.heldOut
        ? source.questions.map((q) => ({ ...q, objectiveIds: q.objectiveIds.filter((id) => ids.has(id)) }))
        : extractQuestions(source, topics)
    for (const q of questions) {
      if (['Apply', 'Design', 'Calculate'].includes(q.task)) q.objectiveIds.forEach((id) => applied.add(id))
    }
    return { ...source, questions }
  })
  const objectives = course.objectives.map((obj) => {
    let supported = false
    let scoped = false
    const refs = obj.refs.filter((ref) => {
      const source = sourcesById.get(ref.sourceId)
      const page = source?.pages.find((p) => p.number === ref.page)
      if (!source || !page) return false
      if (source.kind === 'syllabus') scoped = true
      if (isSupport(source) && readable(page)) supported = true
      return true
    })
    return {
      ...obj,
      refs,
      prerequisites: obj.prerequisites.filter((id) => id !== obj.id && ids.has(id)),
      missing: !supported && !obj.guided,
      outOfScope: hasScope && !obj.guided && !scoped && !obj.include,
      bothSkills: obj.bothSkills ?? (applied.has(obj.id) || undefined),
    }
  })
  return { ...course, sources, objectives }
}

/** Decode pages imported when any symbol marked its slide as unreadable. */
export function repairSymbols(course: Course): Course {
  let changed = false
  const sources = course.sources.map((source) => ({
    ...source,
    pages: source.pages.map((page) => {
      const text = readSymbols(page.text)
      if (text === page.text) return page
      changed = true
      const { needsAttention, reason, ...rest } = page
      if (!reason?.startsWith('Some text could not be decoded')) return { ...page, text }
      return inspectPage({ ...rest, text })
    }),
  }))
  return changed ? reconcile({ ...course, sources }) : course
}

export function correctPage(course: Course, sourceId: string, pageNumber: number, details: string): Course {
  const source = course.sources.find((s) => s.id === sourceId && !s.heldOut)
  const page = source?.pages.find((p) => p.number === pageNumber)
  if (!source || !page || !details.trim()) return course
  const corrected = { ...page, details: details.trim() }
  const updated = {
    ...source,
    pages: source.pages.map((p) => (p.number === pageNumber ? corrected : p)),
  }
  // Only derive a new objective when the student first transcribes a page
  // that had no usable text. Later edits must preserve any manual removals.
  const linked = course.objectives.some((obj) =>
    obj.refs.some((ref) => ref.sourceId === sourceId && ref.page === pageNumber),
  )
  const objectives =
    !course.guided && !linked && !page.details && page.needsAttention && !isQuestionSource(source)
      ? addObjectives(course, { ...source, pages: [{ ...corrected, text: '' }] }, [])
      : course.objectives
  return reconcile({
    ...course,
    objectives,
    sources: course.sources.map((s) => (s.id === sourceId ? updated : s)),
  })
}

export async function importSource(
  course: Course,
  input: SourceInput,
  suggestions: Suggestion[] = [],
): Promise<Course> {
  const name = input.name.trim() || 'Untitled material'
  if (!input.pages.length) throw new Error('Add a PDF or some text to continue.')
  if (input.heldOut && !['exam', 'practice', 'recalled'].includes(input.kind)) {
    throw new Error('Only exams and practice questions can be set aside.')
  }
  const examId = input.kind === 'exam' ? input.examId?.trim() || name : undefined
  const body = normalize(input.pages.map((page) => page.text).join(' '))
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body || normalize(name)))
  const fingerprint = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join(
    '',
  )
  const duplicate = course.sources.find(
    (s) =>
      (s.fingerprint === fingerprint && (s.kind === input.kind || s.heldOut || input.heldOut)) ||
      (examId && s.kind === 'exam' && normalize(s.examId || s.name) === normalize(examId)),
  )
  if (duplicate) throw new Error('Already imported as “' + duplicate.name + '”. This copy was skipped.')
  const source: Source = {
    ...input,
    id: crypto.randomUUID(),
    name,
    examId,
    fingerprint,
    questions: [],
    // Decoded after the fingerprint, which must match copies imported earlier.
    pages: input.pages
      .map((page) => (page.needsAttention ? page : inspectPage(page)))
      .map((page) => ({ ...page, text: readSymbols(page.text) })),
  }
  // A study path decides its own objectives when it is extended with new material.
  const objectives =
    isQuestionSource(source) || course.guided ? course.objectives : addObjectives(course, source, suggestions)
  return reconcile({ ...course, sources: [...course.sources, source], objectives })
}
