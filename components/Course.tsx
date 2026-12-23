import { useState } from 'react'
import {
  ArrowRight,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Clock3,
  FileText,
  History as HistoryIcon,
  Pencil,
  Plus,
  RotateCcw,
  Settings2,
  Timer,
  Trash2,
  Upload,
} from 'lucide-react'
import { lookup, message, type Actions } from '../lib/client'
import type { Course, Objective, Source, Ref } from '../lib/types'
import { formatDate, shift, clock } from '../lib/dates'
import { reconcile } from '../lib/materials'
import { courseLectures } from '../lib/lectures'
import { estimatedMinutes, examStats, statusFor, inScope } from '../lib/planner'
import { Modal, References } from './Common'
import { LanguageReview } from './English'
import { AnnotationIndex } from './Annotations'
import { kinds } from './Materials'

export function CourseForm({
  actions,
  create,
  close,
  save,
  manage,
  only,
}: {
  actions: Actions
  create: boolean
  close: () => void
  save: (c: Course) => void
  manage: (action: 'reset' | 'delete') => Promise<void>
  /** There is no other course to go to after deleting this one. */
  only: boolean
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function run(action: 'reset' | 'delete', question: string) {
    if (!confirm(question)) return
    setBusy(true)
    setError('')
    try {
      await manage(action)
    } catch (e) {
      setError(message(e))
      setBusy(false)
    }
  }

  const current: Course = create
    ? {
        name: '',
        format: 'Written exam',
        minutes: 15,
        examDate: shift(actions.today, 30),
        objectives: [],
        sources: [],
        attempts: [],
      }
    : actions.book.course
  return (
    <Modal title={create ? 'New course' : 'Course settings'} close={close}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault()
          const fields = new FormData(e.currentTarget)
          save({
            ...current,
            name: String(fields.get('name')).trim(),
            format: String(fields.get('format')).trim(),
            examDate: String(fields.get('examDate')),
            minutes: Number(fields.get('minutes')),
          })
        }}
      >
        <label>
          Course name
          <input
            name="name"
            required
            maxLength={70}
            pattern=".*\S.*"
            autoFocus
            defaultValue={current.name}
            placeholder="e.g. Network Security"
          />
        </label>
        <label>
          Exam date (optional)
          <input type="date" name="examDate" defaultValue={current.examDate} />
        </label>
        <label>
          Usual study time in minutes
          <input type="number" defaultValue={current.minutes} min={1} max={240} name="minutes" required />
        </label>
        <label>
          Exam format
          <input list="formats" name="format" defaultValue={current.format} required pattern=".*\S.*" />
        </label>
        <datalist id="formats">
          {[
            'Written exam',
            'Multiple choice',
            'Oral exam',
            'True or false',
            'Problem solving',
            'Mixed format',
          ].map((v) => (
            <option key={v}>{v}</option>
          ))}
        </datalist>
        <button className="primary" disabled={busy}>
          {create ? 'Create course' : 'Save changes'}
          <ArrowRight size={17} />
        </button>
      </form>
      {!create && (
        <div className="stack">
          <hr />
          <div className="spread wrap">
            <small>Keeps settings and materials, clears the rest.</small>
            <button
              className="link dangerText"
              disabled={busy}
              onClick={() =>
                void run(
                  'reset',
                  'Start “' +
                    current.name +
                    '” over? Its topics, lessons, exercises, sessions and all your answers will be deleted. Your materials stay. This cannot be undone.',
                )
              }
            >
              <RotateCcw size={16} />
              Start course over
            </button>
          </div>
          <div className="spread wrap">
            <small>
              {only
                ? 'This is your only course. Create another one before deleting it.'
                : 'Removes everything, including the uploaded PDFs.'}
            </small>
            <button
              className="link dangerText"
              disabled={busy || only}
              onClick={() =>
                void run(
                  'delete',
                  'Delete “' +
                    current.name +
                    '”? Its materials, PDFs, lessons and all your answers will be deleted. This cannot be undone.',
                )
              }
            >
              <Trash2 size={16} />
              Delete course
            </button>
          </div>
          {error && <p role="alert">{error}</p>}
        </div>
      )}
    </Modal>
  )
}

export function History({ actions, close }: { actions: Actions; close: () => void }) {
  const { course, completions } = actions.book
  const attempts = course.attempts.filter((a) => !a.id.startsWith('demo-'))
  const later = attempts.filter(
    (a) =>
      a.variation &&
      !a.assisted &&
      a.result !== 'ungraded' &&
      attempts.some((b) => b.objectiveId === a.objectiveId && b.day <= shift(a.day, -3)),
  )
  return (
    <Modal title="Study history" close={close}>
      <div className="stack">
        <div className="inset stack">
          <strong className="row">
            <Clock3 size={17} />
            {clock(
              (actions.book.studied || 0) +
                (actions.book.session?.elapsed || 0) +
                (actions.book.place?.seconds || 0),
            )}{' '}
            studied · {attempts.length} personal attempts
          </strong>
          <p>
            {
              course.objectives.filter((o) => inScope(o) && !statusFor(course, o.id, actions.today).attempted)
                .length
            }{' '}
            topics still uncovered
          </p>
          <p>
            Legacy measure · {later.filter((a) => a.result === 'correct').length} of {later.length} unaided
            variations correct after at least 3 days
          </p>
        </div>
        {!!completions?.length && (
          <details>
            <summary>
              <strong>Completed lessons</strong> · {completions.length}
            </summary>
            <ul className="stack" style={{ paddingLeft: 18 }}>
              {completions
                .slice()
                .reverse()
                .map((c) => (
                  <li key={c.id}>
                    {c.title || (c.kind === 'review' ? 'Review' : 'Study session')}
                    <small>
                      {formatDate(c.day)} · {clock(c.seconds)} studied
                    </small>
                  </li>
                ))}
            </ul>
          </details>
        )}
        {!course.attempts.length && <p>Your answers and feedback will appear here after you study.</p>}
        {course.attempts
          .slice()
          .reverse()
          .map((a) => {
            const obj = course.objectives.find((o) => o.id === a.objectiveId)
            return (
              <details key={a.id}>
                <summary>
                  <strong>{obj?.title || 'Removed topic'}</strong> ·{' '}
                  {a.result === 'partial' ? 'partially correct' : a.result}
                  <small>
                    {a.id.startsWith('demo-') ? 'Sample · ' : ''}
                    {formatDate(a.day)} · {a.skill} · {a.assisted ? 'with help' : 'unaided'} ·{' '}
                    {clock(a.seconds)}
                  </small>
                </summary>
                <div className="stack">
                  <p className="prose">{a.question}</p>
                  <div className="inset prose">{a.answer}</div>
                  <strong>{a.ai ? 'AI-generated feedback' : 'Local feedback'}</strong>
                  <p className="prose">{a.feedback}</p>
                  <LanguageReview actions={actions} attempt={a} allowed={actions.ai} />
                  {(a.refs || obj) && <References actions={actions} refs={a.refs ?? obj!.refs} />}
                </div>
              </details>
            )
          })}
      </div>
    </Modal>
  )
}

function EditObjective({
  actions,
  initial,
  close,
}: {
  actions: Actions
  initial: Objective
  close: () => void
}) {
  const { course, session } = actions.book
  const [obj, set] = useState(initial)
  const [merge, mergeInto] = useState('')
  const [error, setError] = useState('')
  const existing = course.objectives.some((o) => o.id === initial.id)
  const locked = session?.activities.some((a) => a.objectiveId === obj.id)
  const others = course.objectives.filter((o) => o.id !== obj.id)
  const choices = course.sources
    .filter((s) => !s.heldOut)
    .flatMap((s) =>
      s.pages.map((p) => ({
        ref: { sourceId: s.id, page: p.number },
        label: s.name + ' · ' + (s.pdf || s.sample ? 'p.' : '¶') + p.number + ' ' + p.text.slice(0, 55),
      })),
    )
  function edit(patch: Partial<Objective>) {
    set({ ...obj, ...patch })
  }
  function submit(remove = false) {
    let objectives = course.objectives.map((o) =>
      o.id === obj.id ? { ...obj, title: obj.title.trim(), chapter: obj.chapter.trim() } : o,
    )
    if (!existing) objectives.push({ ...obj, title: obj.title.trim(), chapter: obj.chapter.trim() })
    let attempts = course.attempts
    if (merge && !remove) {
      objectives = others.map((o) =>
        o.id === merge
          ? {
              ...o,
              refs: [...o.refs, ...obj.refs.filter((r) => !o.refs.some((v) => same(r, v)))],
              prerequisites: [...new Set([...o.prerequisites, ...obj.prerequisites])].filter(
                (id) => id !== merge && id !== obj.id,
              ),
              bothSkills: o.bothSkills || obj.bothSkills,
            }
          : { ...o, prerequisites: o.prerequisites.map((id) => (id === obj.id ? merge : id)) },
      )
      attempts = attempts.map((a) => (a.objectiveId === obj.id ? { ...a, objectiveId: merge } : a))
    }
    const updated = reconcile({ ...course, attempts, objectives: remove ? others : objectives })
    const visited = new Set<string>(),
      path = new Set<string>()
    function cycle(id: string): boolean {
      if (path.has(id)) return true
      if (visited.has(id)) return false
      path.add(id)
      visited.add(id)
      if (updated.objectives.find((o) => o.id === id)?.prerequisites.some(cycle)) return true
      path.delete(id)
      return false
    }
    if (updated.objectives.some((o) => cycle(o.id))) {
      setError('These prerequisites would create a loop. Remove one and try again.')
      return
    }
    actions.update({ course: updated })
    close()
  }
  function same(a: Ref, b: Ref) {
    return a.sourceId === b.sourceId && a.page === b.page
  }
  return (
    <Modal title={existing ? 'Edit topic' : 'New topic'} close={close}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <label>
          Topic
          <input
            required
            pattern=".*\S.*"
            value={obj.title}
            onChange={(e) => edit({ title: e.target.value })}
          />
        </label>
        <label>
          Chapter
          <input
            required
            pattern=".*\S.*"
            value={obj.chapter}
            onChange={(e) => edit({ chapter: e.target.value })}
          />
        </label>
        <label>
          What you should be able to do
          <textarea
            rows={2}
            value={obj.description || ''}
            onChange={(e) => edit({ description: e.target.value })}
          />
        </label>
        <label>
          Estimated minutes
          <input
            type="number"
            required
            min={1}
            max={180}
            value={obj.minutes || ''}
            onChange={(e) => edit({ minutes: Number(e.target.value), manualMinutes: true })}
          />
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={!!obj.bothSkills}
            onChange={(e) => edit({ bothSkills: e.target.checked })}
          />
          Practise both explaining and applying
        </label>
        {course.sources.some((s) => s.kind === 'syllabus') && (
          <label className="check">
            <input
              type="checkbox"
              checked={!!obj.include}
              onChange={(e) => edit({ include: e.target.checked })}
            />
            Include even if outside the syllabus
          </label>
        )}
        <details>
          <summary>Source references · {obj.refs.length}</summary>
          <div className="scroll stack">
            {choices.map(({ ref, label }, i) => (
              <label key={i} className="check">
                <input
                  type="checkbox"
                  checked={obj.refs.some((r) => same(r, ref))}
                  onChange={(e) =>
                    edit({
                      refs: e.target.checked ? [...obj.refs, ref] : obj.refs.filter((r) => !same(r, ref)),
                    })
                  }
                />
                {label}
              </label>
            ))}
            {!choices.length && 'Add notes or slides to support this topic.'}
          </div>
        </details>
        {others.length > 0 && (
          <details>
            <summary>Prerequisites · {obj.prerequisites.length}</summary>
            <div className="stack scroll">
              {others.map((o) => (
                <label key={o.id} className="check">
                  <input
                    type="checkbox"
                    checked={obj.prerequisites.includes(o.id)}
                    onChange={(e) =>
                      edit({
                        prerequisites: e.target.checked
                          ? [...obj.prerequisites, o.id]
                          : obj.prerequisites.filter((id) => id !== o.id),
                      })
                    }
                  />
                  {o.title}
                </label>
              ))}
            </div>
          </details>
        )}
        {existing && others.length > 0 && !locked && (
          <label>
            Merge into
            <select value={merge} onChange={(e) => mergeInto(e.target.value)}>
              <option value="">Keep separate</option>
              {others.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.title}
                </option>
              ))}
            </select>
          </label>
        )}
        {locked && <p>Finish your session before removing or merging this topic.</p>}
        {error && <p role="alert">{error}</p>}
        <div className="spread">
          {existing && !locked && (
            <button
              type="button"
              className="link dangerText"
              onClick={() => {
                if (confirm('Remove this topic? Previous answers stay in history.')) submit(true)
              }}
            >
              Remove
            </button>
          )}
          <button className="primary">
            {merge ? 'Merge topics' : existing ? 'Save changes' : 'Add topic'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

export function CoursePage(actions: Actions & { showMock: () => void }) {
  const { book, today, update, edit, add, history, source, showMock } = actions
  const { course } = book
  const [selected, setSelected] = useState<Objective>()
  const [expanded, expand] = useState('')
  const [mock, setMock] = useState<Source>()
  const [onlyMissing, setOnlyMissing] = useState(false)
  const lectures = courseLectures(course)
  const scope = course.objectives.filter(inScope)
  const missing = scope.filter((o) => o.missing)
  const filtered = onlyMissing && missing.length > 0
  // Long courses start folded, so the list can be read at a glance.
  const folded = course.objectives.length > 30 && !filtered
  const draft = !course.guided && !book.sample && scope.length > 0 && course.sources.some((s) => s.pdf)
  const examCount = course.sources.filter((s) => s.kind === 'exam' && !s.heldOut).length
  const syllabus = course.sources.some((s) => s.kind === 'syllabus')
  return (
    <>
      <div className="pageTitle spread wrap">
        <div>
          <div className="eyebrow">{book.sample ? 'Sample course' : 'Course'}</div>
          <h1>{course.name}</h1>
          <p>
            {course.format} · {course.minutes} min daily
            {course.examDate ? ' · Exam on ' + formatDate(course.examDate) : ''}
          </p>
        </div>
        <div className="row wrap">
          <button className="secondary" onClick={edit}>
            <Settings2 size={17} />
            Edit course
          </button>
          <button className="primary" onClick={add}>
            <Upload size={17} />
            Add material
          </button>
        </div>
      </div>
      {book.sample && (
        <div className="inset spread wrap">
          This sample includes example material and study history.
          <button className="link" onClick={actions.create}>
            Create your own course <ArrowRight size={15} />
          </button>
        </div>
      )}
      <div className="dashboard course">
        <section className="panel stack">
          <div className="spread">
            <h2>Topics to study</h2>
            <button
              className="link"
              onClick={() =>
                setSelected({
                  id: crypto.randomUUID(),
                  title: '',
                  chapter: course.objectives.at(-1)?.chapter || 'General',
                  minutes: 5,
                  refs: [],
                  prerequisites: [],
                  include: true,
                })
              }
            >
              <Plus size={16} />
              Add topic
            </button>
          </div>
          <p>
            What you should be able to explain or apply at the exam. Folio uses this list to plan your
            sessions and reviews, and to show what you haven’t tried yet.
          </p>
          <p className="muted">
            {scope.length} {scope.length === 1 ? 'topic' : 'topics'} · Based on{' '}
            {syllabus ? 'the syllabus' : 'course material'}
          </p>
          {draft && (
            <div className="inset stack">
              <span>
                <strong>This list is a first draft.</strong> It has about one topic per slide, named after the
                slide title. Percorso replaces it with modules made of related topics, each with a lesson and
                exercises.
              </span>
              <button className="link" onClick={() => actions.go('Percorso')}>
                Open Percorso <ArrowRight size={15} />
              </button>
            </div>
          )}
          {missing.length > 0 && (
            <div className="warning stack">
              <span>
                <strong>
                  {missing.length} {missing.length === 1 ? 'topic needs' : 'topics need'} material.
                </strong>{' '}
                Folio has no readable text for {missing.length === 1 ? 'it' : 'them'}, so{' '}
                {missing.length === 1 ? 'it stays' : 'they stay'} out of your plan. Open a topic to see what
                to add.
              </span>
              <button className="link" aria-pressed={filtered} onClick={() => setOnlyMissing(!filtered)}>
                {filtered ? 'Show all topics' : 'Show only these'}
              </button>
            </div>
          )}
          {!lectures.length && course.sources.length > 0 && (
            <div className="empty">
              <BookOpen size={29} />
              <h3>No topics yet</h3>
              <p>Your materials are ready. Build a study path from them.</p>
              <button className="primary" onClick={() => actions.go('Percorso')}>
                Open Percorso
              </button>
            </div>
          )}
          {!lectures.length && !course.sources.length && (
            <div className="empty">
              <BookOpen size={29} />
              <h3>Start with your notes</h3>
              <p>Paste text or upload PDFs to get a first list of topics.</p>
              <button className="primary" onClick={add}>
                Add material
              </button>
            </div>
          )}
          {lectures.map(({ title, sections }) => {
            const topics = sections.flat().filter((o) => !filtered || missing.includes(o))
            if (!topics.length) return
            const tried = topics.filter((o) => statusFor(course, o.id, today).attempted).length
            return (
              <details key={topics[0].id + folded} className="chapterGroup" open={!folded}>
                <summary className="chapter">
                  <h3>{title}</h3>
                  <small>
                    {tried} of {topics.length} tried
                  </small>
                </summary>
                {topics.map((o, i) => {
                  const status = statusFor(course, o.id, today)
                  const exam = examStats(course, o.id)
                  const open = o.id === expanded
                  const unread = o.refs.find((r) => {
                    const { source, page } = lookup(course, r)
                    return source?.kind !== 'syllabus' && page?.needsAttention && !page.details
                  })
                  const label = !inScope(o)
                    ? 'Outside syllabus'
                    : o.missing
                      ? 'Missing material'
                      : status.confirmed
                        ? 'Confirmed on review'
                        : status.mistake || status.partial
                          ? 'Try again'
                          : status.attempted
                            ? 'Attempted'
                            : 'Not attempted'
                  return (
                    <div key={o.id} className="objective">
                      {(sections.length > 1 || o.chapter !== title) &&
                        topics[i - 1]?.chapter !== o.chapter && (
                          <h4 className="lectureSection">{o.chapter}</h4>
                        )}
                      <button
                        className="spread"
                        aria-expanded={open}
                        onClick={() => expand(open ? '' : o.id)}
                      >
                        <span>
                          <strong>{o.title}</strong>
                          <small className={o.missing ? 'dangerText' : ''}>
                            {label} · {estimatedMinutes(course, o)} min{exam.count ? ' · ' + exam.label : ''}
                          </small>
                        </span>
                        <ChevronDown size={18} className="chevron" />
                      </button>
                      {open && (
                        <div className="stack detail">
                          {o.description && <p>{o.description}</p>}
                          {o.missing && inScope(o) && (
                            <p className="dangerText">
                              {unread
                                ? 'Folio couldn’t read enough on this page. Open it and describe what it shows.'
                                : 'Your notes don’t cover this yet. Add material about it, or edit the topic to link a page you already have.'}
                            </p>
                          )}
                          {o.missing && inScope(o) && (
                            <button
                              className="secondary"
                              onClick={() => (unread ? actions.source(unread) : add())}
                            >
                              {unread ? 'Open the page' : 'Add material'}
                            </button>
                          )}
                          <div className="row wrap">
                            <span className="sourceLink">
                              {status.explain && <Check size={15} />}I can explain it
                            </span>
                            {o.bothSkills && (
                              <span className="sourceLink">
                                {status.apply && <Check size={15} />}I can apply it
                              </span>
                            )}
                          </div>
                          {status.due && <p>Next review · {formatDate(status.due)}</p>}
                          {o.prerequisites.length > 0 && (
                            <p>
                              Study first ·{' '}
                              {o.prerequisites
                                .map((v) => course.objectives.find((t) => t.id === v)?.title)
                                .join(', ')}
                            </p>
                          )}
                          <References
                            actions={actions}
                            refs={[
                              ...o.refs,
                              ...exam.sourceIds.map((id) => ({
                                sourceId: id,
                                page: course.sources
                                  .find((s) => s.id === id)!
                                  .questions.find((q) => q.objectiveIds.includes(o.id))!.page,
                              })),
                            ]}
                          />
                          <div className="spread wrap">
                            <button className="link" onClick={() => setSelected(o)}>
                              <Pencil size={15} />
                              Edit topic
                            </button>
                            {!o.missing && !book.session && !course.guided && (
                              <button
                                className="link"
                                onClick={() =>
                                  actions.start(
                                    [
                                      {
                                        objectiveId: o.id,
                                        minutes: o.minutes,
                                        kind: status.attempted ? 'review' : 'new',
                                        reason: 'Selected from your course',
                                        skill: status.nextSkill,
                                      },
                                    ],
                                    o.minutes,
                                  )
                                }
                              >
                                Study now
                                <ArrowRight size={15} />
                              </button>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  )
                })}
              </details>
            )
          })}
        </section>
        <aside className="panel stack">
          <div className="spread">
            <h2>Materials</h2>
            <button className="icon" aria-label="Add source" onClick={add}>
              <Plus size={22} />
            </button>
          </div>
          <p>
            {examCount} complete {examCount === 1 ? 'exam' : 'exams'} ·{' '}
            {course.sources.filter((s) => s.heldOut).length} set aside
          </p>
          {!course.sources.length && (
            <p>
              Slides and notes are enough. You can also add a syllabus, past exams and practice questions.
            </p>
          )}
          {course.sources.map((s) => {
            const flagged = s.pages.filter((p) => p.needsAttention && !p.details)
            const gaps = s.questions.filter(
              (q) => !q.objectiveIds.some((id) => course.objectives.some((o) => o.id === id && !o.missing)),
            )
            return (
              <button
                className="file"
                key={s.id}
                onClick={() =>
                  s.heldOut
                    ? setMock(s)
                    : source({
                        sourceId: s.id,
                        page: flagged[0]?.number || gaps[0]?.page || s.pages[0].number,
                      })
                }
              >
                {s.heldOut ? <Timer size={19} /> : <FileText size={19} />}
                <span>
                  <strong>{s.name}</strong>
                  <small>
                    {kinds[s.kind]} ·{' '}
                    {s.heldOut
                      ? 'Timed mock'
                      : s.pages.length +
                        (s.pdf || s.sample ? ' page' : ' paragraph') +
                        (s.pages.length === 1 ? '' : 's')}
                  </small>
                  {!s.heldOut && gaps.length > 0 && (
                    <small className="dangerText">
                      Missing material · {gaps.length} {gaps.length === 1 ? 'question' : 'questions'}
                    </small>
                  )}
                  {!s.heldOut && flagged.length > 0 && (
                    <small className="dangerText">
                      {flagged.length} {flagged.length === 1 ? 'needs' : 'need'} attention
                    </small>
                  )}
                </span>
                <ChevronRight size={16} />
              </button>
            )
          })}
          <AnnotationIndex actions={actions} />
          <button className="link" onClick={history}>
            <HistoryIcon size={16} />
            Study history
          </button>
        </aside>
      </div>
      {selected && (
        <EditObjective actions={actions} initial={selected} close={() => setSelected(undefined)} />
      )}
      {mock && (
        <Modal title="Timed mock exam" close={() => setMock(undefined)}>
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault()
              const start = Date.now()
              update({
                mock: {
                  sourceId: mock.id,
                  start,
                  end: start + Number(new FormData(e.currentTarget).get('length')) * 60000,
                  answers: [],
                },
              })
              showMock()
            }}
          >
            <strong>{mock.name}</strong>
            <p>
              This paper is excluded from lessons and exam counts. You’ll have no hints and the clock keeps
              running if you close the app.
            </p>
            {book.mock?.finished && <p>Starting again will replace your last mock answers.</p>}
            {book.mock?.finished && book.mock.sourceId === mock.id && (
              <button type="button" className="link" onClick={showMock}>
                Review last answers
              </button>
            )}
            <label>
              Time limit in minutes
              <input name="length" type="number" defaultValue={60} min={1} max={360} required />
            </label>
            <button className="primary">Begin timed exam</button>
          </form>
        </Modal>
      )}
    </>
  )
}
