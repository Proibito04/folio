import { sampleTopics } from './sample'
import type { Activity, Course, Feedback, Lesson, Objective, Ref } from './types'

const normalize = (s: string) =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
const samePage = (a: Ref, b: Ref) => a.sourceId === b.sourceId && a.page === b.page
const ungraded = (feedback: string): Feedback => ({ result: 'ungraded', feedback })
const noEvidence =
  'Open the source and add the missing text or diagram details before trying this question again.'
const skipped =
  /^(i )?(do not know|don t know|dont know|not sure|have no idea|idk|no idea|i m not sure|unknown)$/

function evidence(course: Course, ref: Ref) {
  const source = course.sources.find((s) => s.id === ref.sourceId && !s.heldOut)
  const page = source?.pages.find((p) => p.number === ref.page)
  if (!source || !page || (page.needsAttention && !page.details?.trim())) return
  const text = [page.text, page.details].filter(Boolean).join('\n').trim()
  if (text) return { text, ref, source }
}

function openPage(course: Course, objective: Objective, activity: Activity) {
  const pages = objective.refs.map((ref) => evidence(course, ref))
  const notes = pages.find((p) => p && (p.source.kind === 'notes' || p.source.kind === 'solution'))
  if (!notes || objective.missing) return

  // A paper can suggest a format. Never use its question as an answer key.
  for (const source of course.sources) {
    if (source.heldOut || !['exam', 'practice', 'recalled'].includes(source.kind)) continue
    const question = source.questions.find((q) => q.objectiveIds.includes(objective.id))
    if (!question) continue
    const ref = { sourceId: source.id, page: question.page }
    if (!evidence(course, ref)) {
      if (activity.skill === 'apply') return { blocked: ref }
      continue
    }
    return { ...notes, refs: [notes.ref, ref], format: question.task }
  }
  return { ...notes, refs: [notes.ref], format: course.format }
}

type Task = { lesson: Lesson; evaluate: (answer: string) => Feedback }
type Evidence = Extract<ReturnType<typeof openPage>, { text: string }>

function sampleTasks(objective: Objective, activity: Activity, page: Evidence): Task[] | undefined {
  const topic = sampleTopics.find((t) => t.id === objective.id && samePage(t.ref, page.ref))
  if (!topic || !page.source.sample || !page.text.includes(topic.explanation)) return
  const prompt = topic[activity.skill]
  const [first, second, brief] = prompt.questions
  const questions = activity.shorter ? [brief, first, second] : prompt.questions
  return questions.map((question) => ({
    lesson: {
      explanation: activity.shorter ? topic.brief : topic.explanation,
      example: topic.example,
      question,
      keyPoints: [prompt.key],
      hint: prompt.hint,
      refs: page.refs,
    },
    evaluate(answer) {
      // These short-answer patterns only cover the curated examples. A conflict
      // or an unfamiliar paraphrase should never be scored by keyword count.
      const claim =
        topic.id === 'sample-least'
          ? answer.replace(
              /\b(no|without|not|cannot|can t) (?:any )?(?:edit\w*|writ\w*|admin\w*|full access)\b/g,
              '',
            )
          : answer
      // In this exercise Mail is explicitly the second service. Accept a
      // precise reference to it without treating every mention as agreement.
      if (
        topic.id === 'sample-firewall' &&
        activity.skill === 'apply' &&
        /^(?:(?:remove|block|deny|revoke)(?: access to)? )?(?:the )?(?:second|extra|other|additional) service(?: (?:should|must) (?:not be allowed|be (?:removed|blocked|denied)))?(?: only app(?: on s2)?)?$/.test(
          answer,
        )
      ) {
        return { result: 'correct', feedback: prompt.key }
      }
      const missing = prompt.accept.findIndex((re) => !re.test(claim))
      const negative = prompt.misconception.test(claim)
      const uncertain =
        /\b(not|never|cannot|shouldn t|can t|isn t|don t|doesn t|wouldn t|instead of|except)\b/.test(claim)
      if (
        answer === normalize(prompt.key) ||
        (missing < 0 && !negative && (!uncertain || topic.id === 'sample-rules'))
      ) {
        return { result: 'correct', feedback: prompt.key }
      }
      if (skipped.test(answer) || (negative && missing >= 0 && !uncertain)) {
        return { result: 'incorrect', feedback: prompt.correction }
      }
      if (
        prompt.missing?.[missing] &&
        !negative &&
        !uncertain &&
        prompt.accept.some((re) => re.test(claim))
      ) {
        return ungraded(prompt.missing[missing])
      }
      return ungraded(
        'I couldn’t verify the whole explanation offline. Compare your reasoning with this key point. ' +
          prompt.key,
      )
    },
  }))
}

// Local recall exercises use words from an actual passage, so the app never
// needs to guess an instructor's intended solution or invent extra facts.
const skipWords = new Set(
  (
    'the and for are was were has have which when where what should could would shall ' +
    'must can may will with that this those these their from into through such than then about using used ' +
    'each only also between they its how example examples means refers consists not do does process ' +
    'use make relies based stands provides requires called describes granting given explain define ' +
    'della delle gli con una sono che per come tra nel nella'
  ).split(' '),
)
const tokenPattern = /[\p{L}\p{N}]+(?:[-’'][\p{L}\p{N}]+)*/gu
const terms = (text: string) => text.match(tokenPattern) ?? []
const keyword = (token: string) =>
  (token.length >= 3 || /^[A-Z]{2}$|^\d+$/.test(token)) && !skipWords.has(normalize(token))

function sentences(text: string) {
  return text
    .replace(/\r/g, '')
    .split(/(?<=[.!?])\s+|\n+/u)
    .map((line) =>
      line
        .replace(/^[\s•#*-]+/u, '')
        .replace(/\s+/gu, ' ')
        .trim(),
    )
    .filter((line) => terms(line).length >= 3)
    .map((line) => (line.length <= 340 ? line : line.slice(0, 340).replace(/\s+\S*$/, '') + '…'))
}

function recallTasks(objective: Objective, activity: Activity, page: Evidence): Task[] {
  const title = new Set(terms(objective.title).filter(keyword).map(normalize))
  const passage = sentences(page.text)
  const isExample = (s: string) => /\b(example|suppose|imagine|esempio|consider)\b|\be\.g\./i.test(s)
  const candidates = passage
    .flatMap((line) => {
      const words = terms(line).filter(keyword)
      const count = new Map<string, number>()
      for (const word of words.map(normalize)) count.set(word, (count.get(word) ?? 0) + 1)
      const matches = [...count.keys()].filter((w) => title.has(w)).length
      const relevance = matches + (activity.skill === 'apply' && isExample(line) ? 2 : 0)
      return words
        .filter((word) => count.get(normalize(word)) === 1)
        .map((word) => ({
          word,
          line,
          score: relevance + Math.min(word.length, 10) / 10 - (title.has(normalize(word)) ? 100 : 0),
        }))
    })
    .sort((a, b) => b.score - a.score)
  if (!candidates.length) return []

  // Replace only the matching word, never an occurrence inside another word.
  const mask = ({ word, line }: (typeof candidates)[number]) =>
    line.replace(tokenPattern, (token) => (token === word ? '____' : token))
  const words = [...new Set(passage.flatMap(terms).filter(keyword))]
  const worked = passage.find(isExample)
  const hidden = candidates.filter((c) => c.score >= 0)
  const prompts = hidden.length ? hidden : candidates
  const variations =
    prompts.length < 3 ? [prompts[0], prompts[1] ?? prompts[0], prompts[0]] : prompts.slice(0, 8)
  return variations.map((item, index) => {
    const { word, line } = item
    const start = passage.indexOf(line)
    const explanation = activity.shorter
      ? line
      : passage
          .slice(Math.max(start - 1, 0), start + 2)
          .filter((s) => s === line || !isExample(s))
          .join(' ')
    const other = candidates.find((c) => c.line === line && c.word !== word) ?? item
    const example =
      worked && worked !== line
        ? worked
        : 'For the gap in “' + mask(other) + '”, the notes give “' + other.word + '”.'
    const unit = /^\d+$/.test(word) ? 'number' : 'word'
    const hint =
      word.length === 1
        ? 'Look for a single digit in the worked example.'
        : 'The missing ' + unit + ' starts with “' + word[0] + '” and has ' + word.length + ' characters.'
    const distractors = words.filter((w) => normalize(w) !== normalize(word)).slice(0, 2)
    const multiple = /multiple choice|mcq/i.test(page.format) && distractors.length > 0
    const alternative = index > 0 && prompts[0] === item
    const binary =
      !multiple && distractors.length > 0 && (alternative || /true\s*(or|\/)\s*false/i.test(page.format))
    const choices = [...distractors]
    const position = (index + word.length) % (choices.length + 1)
    choices.splice(position, 0, word)
    const truth = (index + word.length) % 2 === 0
    const target = truth ? word : distractors[0]
    const key = binary ? (truth ? 'True' : 'False') : word
    const letter = 'ABC'[position]

    let question = activity.shorter
      ? 'Missing ' + unit + '? “' + mask(item) + '”'
      : 'Which ' + unit + ' completes this line from your material? “' + mask(item) + '”'
    if (multiple) {
      question =
        'Choose the missing ' +
        unit +
        ' in “' +
        mask(item) +
        '”\n' +
        choices.map((name, i) => 'ABC'[i] + '. ' + name).join('   ')
    } else if (binary) {
      question = 'True or false? “' + target + '” completes “' + mask(item) + '”'
    } else if (alternative) {
      question =
        (index === 1 ? 'Supply the missing ' + unit + ' from memory. ' : 'Fill in the blank. ') +
        '“' +
        mask(item) +
        '”'
    } else if (activity.skill === 'apply' && !activity.shorter) {
      question =
        'A classmate left a gap in these notes. Supply the missing ' + unit + '. “' + mask(item) + '”'
    }
    const correction = (binary ? key + '. ' : '') + 'The missing ' + unit + ' is “' + word + '”.'
    const keyPoint = correction + ' ' + line
    return {
      lesson: { explanation, example, question, keyPoints: [key], hint, refs: page.refs },
      evaluate(answer) {
        const accepted = [key]
        if (multiple) accepted.push(letter, letter + ' ' + word)
        if (!binary) accepted.push(line, 'the missing ' + unit + ' is ' + word)
        if (accepted.some((a) => normalize(a) === answer)) {
          return { result: 'correct', feedback: keyPoint }
        }
        const definite = binary
          ? /^(true|false)$/.test(answer)
          : multiple
            ? choices.some((name, i) =>
                [name, 'ABC'[i], 'ABC'[i] + ' ' + name].map(normalize).includes(answer),
              )
            : !answer.includes(' ')
        if (definite || skipped.test(answer))
          return {
            result: 'incorrect',
            feedback: multiple ? 'Correct answer · ' + letter + '. ' + word : correction,
          }
        return ungraded('I can only check the exact answer from this passage offline. ' + keyPoint)
      },
    }
  })
}

function tasksFor(course: Course, activity: Activity): { tasks: Task[]; refs: Ref[] } {
  const objective = course.objectives.find((o) => o.id === activity.objectiveId)
  if (!objective) return { tasks: [], refs: [] }
  const page = openPage(course, objective, activity)
  if (!page) {
    const refs = objective.refs.filter((ref) =>
      course.sources.some((s) => s.id === ref.sourceId && !s.heldOut),
    )
    return { tasks: [], refs }
  }
  if (page.blocked) return { tasks: [], refs: [page.blocked] }
  const tasks =
    (objective.sample && sampleTasks(objective, activity, page)) || recallTasks(objective, activity, page)
  return { tasks, refs: page.refs }
}

export function lessonFor(course: Course, activity: Activity, variant: number): Lesson {
  const { tasks, refs } = tasksFor(course, activity)
  if (!tasks.length) {
    return {
      explanation: 'This objective needs a readable source before it can be checked.',
      example: noEvidence,
      question: 'What does your source say about this objective?',
      hint: noEvidence,
      keyPoints: [],
      refs,
    }
  }
  const index = Math.abs(variant) % tasks.length
  if (variant > 0) {
    // A student can switch between short and full sessions. Prefer an unseen
    // prompt even when the variant index now points to a previous question.
    const seen = course.attempts
      .filter((a) => a.objectiveId === activity.objectiveId && a.skill === activity.skill)
      .map((a) => a.question)
    const ordered = [...tasks.slice(index), ...tasks.slice(0, index)]
    const next =
      ordered.find((t) => !seen.includes(t.lesson.question)) ??
      ordered.find((t) => seen.at(-1) !== t.lesson.question)
    if (next) return next.lesson
  }
  return tasks[index].lesson
}

export function gradeAnswer(course: Course, activity: Activity, lesson: Lesson, answer: string): Feedback {
  if (lesson.ai)
    return ungraded('This question needs the model to check your answer. Your work has been saved.')
  if (!normalize(answer)) return ungraded('There is no answer to check.')
  const task = tasksFor(course, activity).tasks.find(
    ({ lesson: expected }) =>
      expected.question === lesson.question &&
      expected.refs.length === lesson.refs.length &&
      expected.refs.every((ref, i) => samePage(ref, lesson.refs[i])) &&
      expected.keyPoints[0] === lesson.keyPoints[0],
  )
  return task ? task.evaluate(normalize(answer)) : ungraded(noEvidence)
}
