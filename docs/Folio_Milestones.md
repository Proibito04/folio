# Folio / ForStudy · Study and review roadmap

**23 December 2026** · Implementation plan for [Proibito04/folio at `05c27567`](https://github.com/Proibito04/folio/commit/05c27567fb01c58d5a6fc85ed408b81107250a5a) · Guided learning first

The first release should let a student set the depth of each exam topic, finish a lesson within the time they set aside, open the next one immediately and check an overdue topic with one question. The main learning measure is whether they can solve a fresh problem several days later without help.

## Decisions for the first release

| Session | Study | Practice on the new material | Break | Total |
| --- | ---: | ---: | ---: | ---: |
| Single part | 35 min | 15 min | — | **50 min** |
| Full module, part A | 28 min | 12 min | 10 min after A | 50 min |
| Full module, part B | 28 min | 12 min | — | 40 min |
| **Full module** | **56 min** | **24 min** | **10 min** | **90 min** |

Both formats devote 70% of active time to learning and 30% to practice. Reviews of earlier topics have their own start button and budget. Keep the existing “Mostra la soluzione” button in place and display the answer **below it**. “Già ripassato?” starts a short verification. Passing it postpones that topic.

Use **Troppo specifica** to exclude a detail or **Solo concetti** to narrow an entire objective. The following defaults are proposals to test. Allow up to one extended answer per session, offer separate 5, 10 or 15 minute review sessions, and prefer a 30–60 second question for quick verification. Research supports retrieval and spacing. It does not establish these exact durations or a universal interval sequence.

**Delivery order.** Ship M0–M3 first, including M1.1 before M2 and M3. M4 separates language feedback from the grade. M5–M6 add annotations and contextual questions. M7 shows what students remember. Apply M8 to each release. Leave implementation coordination to [T3](#t3-handoff).

| Milestone | Outcome | Release |
| --- | --- | --- |
| M0 | Stable session plans and trustworthy attempt history | First |
| M1 | Solution below the button, saved option order, pinned next lesson | First |
| M1.1 | Per-topic exam depth and a way to exclude overly specific details | First |
| M2 | 50 or 90 minutes, shorter practice and one exercise language | First |
| M3 | Separate review and a quick check before postponing a topic | First |
| M4 | Independent English and subject feedback | Second |
| M5 | Coloured highlights and private comments | Second |
| M6 | Questions grounded in the selected page or lesson block | Second |
| M7 | Course statistics with direct links to weak skills | Second |
| M8 | Regression checks and a personal learning pilot | Both |

## Findings that change the implementation

| What exists on `main` | What needs to change |
| --- | --- |
| [Lesson instructions](https://github.com/Proibito04/folio/blob/05c27567fb01c58d5a6fc85ed408b81107250a5a/lib/prompts.ts#L13-L59) ask **each part** for 2–3 inline checks and 6–7 practice items, including at least 3 written responses. | A two-part module can ask for 16–20 interactions and at least 6 written responses. Set a budget for the complete session. Count inline checks and feedback. |
| [Generation](https://github.com/Proibito04/folio/blob/05c27567fb01c58d5a6fc85ed408b81107250a5a/lib/generate.ts#L337-L390) validates individual bodies, accepts half the practice slots and allows the returned type to override the slot. | Enforce the requested format and required coverage in application code. A valid JSON response can still be the wrong lesson. |
| [The planner](https://github.com/Proibito04/folio/blob/05c27567fb01c58d5a6fc85ed408b81107250a5a/lib/planner.ts#L23-L93) tracks confidence, assistance, separate days and the next skill. [Guided review](https://github.com/Proibito04/folio/blob/05c27567fb01c58d5a6fc85ed408b81107250a5a/lib/path.ts#L128-L159) takes up to two questions per objective and ten in total. | Use the missing skill in selection. Treat a short review as a time budget. Preserve a reason for every question shown. |
| [Progress](https://github.com/Proibito04/folio/blob/05c27567fb01c58d5a6fc85ed408b81107250a5a/lib/path.ts#L97-L116) counts any attempt on a stored non-quick exercise. [The player](https://github.com/Proibito04/folio/blob/05c27567fb01c58d5a6fc85ed408b81107250a5a/components/Player.tsx#L160-L169) can finish after skipping everything. | Track lesson coverage, review evidence and session closure separately. Never let a review answer silently finish a lesson. |
| [The exercise schema](https://github.com/Proibito04/folio/blob/05c27567fb01c58d5a6fc85ed408b81107250a5a/lib/path-schema.ts#L135-L197) already supports single and multiple correct choices. Written items require bilingual fields. [The grader](https://github.com/Proibito04/folio/blob/05c27567fb01c58d5a6fc85ed408b81107250a5a/lib/generate.ts#L497-L525) returns both types of feedback together. | Change the mix, support a short reason when useful, generate one exercise language, and let the two corrections finish independently. |
| [Source pages](https://github.com/Proibito04/folio/blob/05c27567fb01c58d5a6fc85ed408b81107250a5a/components/Materials.tsx#L422-L451) show an embedded PDF and extracted text. [Lessons](https://github.com/Proibito04/folio/blob/05c27567fb01c58d5a6fc85ed408b81107250a5a/components/Player.tsx#L205-L218) group references by part. | Start with selectable text and exact anchors. Add a PDF text layer and verifiable page references for lesson excerpts. |

## M0 · Define the session and evidence contracts

**Starts first.** Keep this change small enough to land before parallel work.

- Define a pure session builder. It receives ordered part IDs, the selected duration, saved exercises and progress. It returns stable step IDs, their estimated seconds, a required or optional flag, the phase and the objective being tested. Store the chosen steps once in the active `Place`. Rebuilding on every render would move drafts when the course changes.
- Give new content a format version. Capture the exercise language, part order, slot purpose and time estimate when generation is queued. Keep old content and open sessions readable. Preserve their order, selections, active time and historical results. Apply new defaults to new sessions without silently regenerating lessons.
- Record whether an attempt belongs to an inline check, regular practice, recap, review or quick verification. Capture the first submission, previous assistance and the skill. Keep the existing IDs and distinguish a retry from a new item. Capture phase timing from the first release so that M7 can use it later. Store active seconds separately from the wall clock, with a unique entry per step and per session.
- Test both [full saves and progress saves](https://github.com/Proibito04/folio/blob/05c27567fb01c58d5a6fc85ed408b81107250a5a/app/api/state/route.ts#L24-L95), including revision conflicts, pause, reload, interruption and double finish. Replace [fake provider routing by duration wording](https://github.com/Proibito04/folio/blob/05c27567fb01c58d5a6fc85ed408b81107250a5a/tests/fake-openai.mjs#L210-L225) with stable operation markers before editing prompts.

**Done when** a legacy course and a paused bilingual lesson round-trip without losing data, a saved plan resumes on the same step, and an interrupted session can be distinguished from a completed one.

## M1 · Fix answer order, answer visibility and the next lesson

**Depends on** M0 for the progress selector. The shuffle and layout tests can start immediately. Publish the choice-shuffle interface during M0 so M2 can work in parallel.

- Shuffle the full option records once on the server after validation and before insertion into `made`. Use a uniform Fisher–Yates permutation with injectable randomness. Leave the existing forced rotation for ordering tasks alone. Allow the original order by chance in a choice question. Keep text, correctness and the explanation together. Reject position-dependent references such as “both A and C”. Persist the same order for retries, history and review. Never reshuffle existing items because [selected answers use indexes](https://github.com/Proibito04/folio/blob/05c27567fb01c58d5a6fc85ed408b81107250a5a/components/Exercise.tsx#L203-L240).
- Keep [the reveal button](https://github.com/Proibito04/folio/blob/05c27567fb01c58d5a6fc85ed408b81107250a5a/components/Exercise.tsx#L416-L485) in its current action row with the same eligibility. Mount a single answer panel immediately **after** it in DOM and visual order. Keep the control mounted with `aria-expanded` and `aria-controls`. Preserve the scroll position and make the panel keyboard-accessible. Move the newly revealed model answer, correct options and explanations, filled gaps, matched pairs or ordered sequence into that panel. Keep earlier feedback and the student’s answer in place. Avoid inserting or duplicating solution text above the button. A retry collapses the panel.
- Reuse [`useNext`](https://github.com/Proibito04/folio/blob/05c27567fb01c58d5a6fc85ed408b81107250a5a/components/Path.tsx#L109-L138) across Today, Percorso and the finish screen. Pin one card above the module list. Resume an open session first. Otherwise show the earliest unfinished required work with its title, estimated time and action. Offer “Completa 1 esercizio” separately from “Rifai”. Show generation or queue status when content is missing. Keep due reviews visible in their own card. Preserve the course order and handle the last lesson explicitly.

**Done when** single-answer and multiple-answer items retain the correct explanations across save, reload and retry, a Playwright assertion places the revealed panel below the trigger without a scroll jump on desktop and a 375 px phone, and a completed lesson exposes the next available action even with reviews due.

## M1.1 · Let the student set exam depth per objective

**Depends on** M0. Define the scope rules before M2 generates new items and M3 selects reviews. The student should be able to say “I want to understand the purpose of these standards without memorising their numbers” and see that choice respected throughout the course.

### Make the change where the problem occurs

1. In Percorso, show **Profondità** next to each learning objective, available before and after generation. A part can set a default for all its objectives. An explicit objective choice takes precedence. Keep mixed settings visible.
2. On any question, inline check or review, offer **Troppo specifica**. The first action is narrow, for example “Non chiedermi i codici ISO per questo argomento”. Alternatives are “Solo concetti per questo argomento” and “Salta solo questa domanda”. Show the affected topic before applying and offer **Annulla**. Skipping one item leaves the preference untouched.
3. Preview two short lines in Italian before applying a wider change. For ISO, show “Devi saper spiegare a cosa serve un ISMS” and “Puoi consultare i numeri delle norme senza impararli a memoria”. Allow a short edit or an explicit exception, such as “Keep the purpose of ISO 27001”. Never silently extend a rule to the entire course.
4. Save the choice on the objective, retire the incompatible question from active study, keep any draft and present a compatible replacement when available. Do not penalise the student for flagging the item. If the student had already submitted it, preserve the original result in history. “Segnala errore” is a separate action for factually incorrect content.

### What each level asks the student to do

| Level | Full-credit standard | Lesson and new practice | Subsequent review |
| --- | --- | --- | --- |
| **Solo concetti** | State the purpose in plain language and recognise one correct example. No lists, standard numbers, versions or verbatim definitions. | 2–3 sentences and one example. At most one short, locally graded question per objective in the lesson, normally 30–60 seconds. No mandatory written justification. | One brief question when due. Vary the example. If wrong, explain the core idea again without increasing detail. |
| **Da esame** · default | Explain, compare or justify the concept, and apply it when the objective requires it. | A concise explanation and representative scenario. Require specific names or values only where the approved goal or exam evidence warrants them. | Target the unresolved skill with a new example at the same scope. |
| **Approfondito** | Solve a multi-step case or explain an important exception and its consequences. | Allow technical details that affect the answer. Follow explicit exclusions even at this level. | Vary the scenario and test the reasoning. Require verbatim identifiers only when explicitly selected. |

These durations and counts are initial product defaults. Keep standard learning intervals for all three levels. A topic can be important and still require only conceptual recall. Repeated errors change the next review date and the feedback. They never raise the selected depth automatically.

**Example for Network Security.** Use “Solo concetti” for standards bodies and the ISO family. Keep the NIST CSF at “Da esame” for its purpose and a simple example. Use “Da esame” for distinguishing a threat from a vulnerability in a scenario. Treat lists of organisations or cloud vendors as reference material. Let the student decide these independently even if the three objectives share a part.

- **Accept** “Why would an organisation use an information security management system?” A full-credit answer can explain the purpose without quoting a standard number.
- **Reject when codes are excluded** “Which numbered standard covers network security design?” Also reject matching exercises, wrong-answer detection, feedback or rubrics that require recalling the same mapping indirectly. Simply printing a standard number in a reference is fine.
- **Allow in context** “A company has an information security policy but no regular way to assess risks or review controls. What would an ISMS add?” This can remain a “Da esame” question even with the code exclusion enabled.

### Enforce the choice in existing and future courses

- Store a versioned scope per stable course and objective ID. Keep depth, excluded detail types and explicit required outcomes independent of [difficulty and skill](https://github.com/Proibito04/folio/blob/05c27567fb01c58d5a6fc85ed408b81107250a5a/lib/path-schema.ts#L56-L62). A recall question can still be excessively specific. Preserve choices on outline approval. Suggest a remap if an objective is split or replaced.
- Derive a single effective scope for teaching, question generation, automated selection, grading, clarification, final recaps and review. For “Solo concetti”, use one conceptual outcome for confirmation. Suspend the original requirement to apply the concept until the student restores it. Detailed explanations remain available on demand and never become required through a chat request.
- Give generated items a checkable statement of what a student must know for full credit, including the knowledge needed to eliminate distractors. Validate this against scope. Check quick items, answer keys and criteria too. A code-only keyword filter would incorrectly reject context and miss indirect questions. Block a stale generation result from replacing material under a newer preference.
- Recheck saved items on a scope change. Immediately set aside incompatible or uncertain items, including those in an open queue. Reuse compatible work. Rebuild only affected requirements and refresh the remaining steps by stable ID, including any quota in the original lesson schema that would force extra exercises. Keep the saved deadline. Keep reading material accessible under “Approfondisci”. If an essential question is missing, offer targeted replacement. Show a pending state offline without marking the topic mastered or forcing a hidden exercise.
- Recalculate current gaps, confirmation, due dates and statistics using compatible evidence. Preserve the full history and the ability to undo. A past error on a code cannot keep the purpose due. A past success on a code cannot prove the purpose either. If no compatible evidence remains, propose one short baseline check. When depth goes back up, re-evaluate the original requirements.
- Use only approved, non-held-out exam examples and syllabus requirements to suggest depth. Cite the source of a suggestion and let the student accept it. Absence from one sample paper is weak evidence. Never override a manual choice. If an exercise asks the learner to find a deliberate error, label that task clearly and correct it in the feedback.

**Done when** changing scope halfway through a generated course removes an ISO matching question from study, “Già ripassato?”, ordinary reviews, recaps and the grading rubric. A conceptual answer earns full credit without numbers. Another objective in the same part keeps its scenario. Reload, undo, queued generation, old attempts and the absence of an eligible replacement are covered by tests. A “Solo concetti” topic can reach confirmation even if the original objective required application.

## M2 · Fit practice to the session and select the language before generation

**Depends on** M0, M1’s shuffle interface and M1.1’s scope rules. **Evidence** [1, 5, 6, 7, 9].

### Build one lesson that fits both modes

Use the same learning objectives and core exercise IDs in both modes. Budget up to 28 minutes for essential explanation and examples per part. In a single-part session allow seven more minutes for a worked example within the chosen scope. Treat time allocations as limits. If the remaining topics only call for an overview, finish early or offer the next lesson. Never pad a short lesson with excluded detail. Keep optional material accessible after the session. Reduce the scope of an overfull part at outline time instead of hiding concepts needed for the exercises.

| Mode | First 9 minutes of practice | Remaining practice |
| --- | --- | --- |
| Single part | Core questions and their feedback | 6 minutes for one open recap of this part |
| Full module A | Same core | 3 minutes of short consolidation, then the break |
| Full module B | Same core | 3 minutes for one focused written recap linking A and B |

- For a part with enough exam-level material, a starting mix for the nine minutes is two short choices at one minute each, one two-minute cloze, match or ordering task, one three-minute scenario and two minutes for feedback. Charge every inline check and its feedback once to the practice budget, pausing the reading counter while it is active. Use a one-sentence justification in at most one scenario per session. For a second scenario use local grading. Adjust the set to cover the objectives and leave room for feedback. Drop optional items first. Never require several long answers disguised as cases, error correction or justified true/false.
- Switch [the step builder](https://github.com/Proibito04/folio/blob/05c27567fb01c58d5a6fc85ed408b81107250a5a/lib/path.ts#L97-L116) from reading both parts first to study A → practice A → break → study B → practice B. Offer the 50-minute option if only one part is ready. Derive time labels and objective estimates from the new session plan, replacing the hard-coded 30-minute assumption in `approve`, Today, Percorso and the player. Preserve custom estimates. Track required study submissions separately from optional practice, the recap and review. A wrong answer counts as work completed and opens a gap. A skip stays unfinished. An ungradable submission remains recorded with no mastery credit. Show an unfinished recap as its own action.
- Set an elapsed limit of **50 minutes for a single part** and **90 minutes for a full module**. Include feedback, waiting and the scheduled break. At minute 40 of a double session, save any remaining work from A and protect the full ten-minute break. Resume with B at minute 50 when the student is ready. A late correction stays attached to A. Preserve the existing active clock for study statistics. Persist the start, break and deadline across reload. At the limit save the draft and offer to resume unfinished work later. Never discard work or mark it correct. Explicitly saving and exiting can resume in a new time block with the remaining steps.
- Reuse the two parallel part-generation jobs. If every objective is “Solo concetti”, replace the open recap with one optional oral self-check and no extra graded item. For a mixed session, use exam-level or advanced objectives for the written recap. For the joint recap, supply the second part’s exercise call with one required objective and a small verified excerpt from each part, isolated from the normal part B questions. Require a criterion about the connection. Validate references against both parts. If one part has no suitable objective for a joint written question, keep both parts playable and offer a clearly labelled local recap for the eligible part. A joint recap belongs to the session history. Only issue per-skill credit when there is explicit evidence for that skill.

### Make short questions worth answering

- Use existing single and multi-select questions. Each distractor should reflect one plausible misconception. Keep options similar in length, avoid positional clues and explain the selected error. Include an application scenario when the relevant skill is `apply`.
- Add `choiceJustify` with exactly one correct option, a one-sentence reason and explicit criteria. Keep selection and draft separate. Check the choice locally. Validate the selected index against the stored options on the server. Grade the reason against the selected text and rubric. Wrong choice → incorrect. Right choice with an incomplete reason → partial. Right choice with all criteria met → correct. On grader failure retain the selection and leave the reason ungraded. Offer a retry.
- Update the outline, lesson and exercise prompts, schema, [slot validation](https://github.com/Proibito04/folio/blob/05c27567fb01c58d5a6fc85ed408b81107250a5a/lib/generate.ts#L337-L390), grading, answer history and clarification together. Check type equality, objective mapping, unique options, required slots, coverage and total estimated seconds. Repair only missing or invalid slots. Keep valid work on a partial failure. Never accept a missing essential item just because half of the set was returned.

### Keep a fresh question for later

Reserve a short, locally gradable variant for each covered objective when generating the exercise set. Target application when the effective scope requires it. Use a short conceptual item for “Solo concetti”. Give it its own scenario, ID, skill and source, and keep it outside the lesson steps and completion denominator. Use the same generation call and keep each variant to one short prompt with a local answer key and feedback. Deduplicate normalized stems and equivalent answer sets so a new ID alone cannot make a repeat count as fresh. For a limited-scope topic this reserve is for a later review only. A missing reserve never blocks a lesson. Replenish an exhausted pool only on explicit request. Measure the extra output against the savings from generating one language.

### Generate exercises in one language

Choose Italiano or English next to “Genera il modulo”. Remember the course default. Snapshot the choice on the queued job, including retries, so changing the setting cannot change a module already in the queue. Show the effective language on the module. Generate one localized version of the question, context, options, feedback, hints and solution for all formats. Keep lesson prose and interface copy in Italian by default. Keep the written answer language independent for students practising English. Preserve the existing switch on older bilingual items.

**Done when** full-length fixtures produce 35/15 or 28/12 + 10 + 28/12, a concept-only fixture can finish early, both modes cover the same essential objectives, at most one extended response appears, and old and new modules can coexist. Test an English job queued before switching back to Italian, a mismatched slot, a missing recap, a partially generated module, a late grade at minute 40, a reload during the break and a deadline during a draft. Measure actual response size and generation time on paired fixtures.

## M3 · Review the skill that is still weak

**Depends on** M0 and M1.1. Develop selection against fixtures while M2 is in progress. Integrate with its item metadata before release. **Evidence** [1, 2, 3, 4, 8].

### Ordinary review

1. Start a separate timed review. Show the total due and what fits, for example “8 argomenti in scadenza · 3 in 5 minuti”. Never subtract this time from the new lesson.
2. Keep the existing priority for confident errors, other mistakes, partial or assisted answers, then due successes. Use due date to break ties. Select the unresolved skill first, then `status.nextSkill`. Prefer an unseen question on that skill, then a different older item, then the previous question if necessary. A new option order is the same item.
3. Give each due objective one turn before spending remaining time on a second item. Apply M1.1 before ranking any stored items or offering quick verification. For “Solo concetti”, cap the review at one short item per objective per session. Use stored items from covered content only. Exclude unseen lesson requirements, cross-part recaps and held-out exam material. Show a short explanation of the selection after answering, such as “Hai confuso durata e permessi”. Avoid leaking the answer in the heading.
4. Save the selected IDs and the reason for each choice. On resume, reconcile changes without replacing an in-progress draft. Leave overflow visible. At exit show answered, skipped and still due. Skipping everything cannot produce a successful review summary.

### “Già ripassato?” on one due objective

Offer one quick, locally graded question on the missing skill. Prefer a new short scenario or a precise cloze with an accepted answer. A generic definition cannot clear an application error. Use a reserved variant when available. If there is no suitable question, offer ordinary review and keep the due date. No live model call is required to start.

| Outcome | What the student sees | Scheduling effect |
| --- | --- | --- |
| Correct first submission without help | The explanation and the next date | Record one successful review. Remove duplicate items for the same resolved objective from the open queue. |
| Correct for one skill, another gap remains | The skill still to practise | Keep the other skill due. Do not mark the entire objective confirmed. |
| Incorrect, partial, assisted or retried | Short corrective feedback and “Ripassa questo punto” | Keep the original due date. Offer ordinary practice. Limit the shortcut to one graded try per objective per day. |
| Skipped, cancelled or ungraded | Return to the due list | Leave the due date and streak unchanged. Never invent a graded attempt. |

**Example.** A student can define least privilege but grants permission indefinitely. Ask them to choose access for a different temporary task. Vary only the resource, action or expiry in each distractor. When they pick permanent access, explain the missing time limit and keep that application skill due. A later definition question cannot close it.

**Implementation detail.** The current planner advances the base day even after a mistake. Tag quick attempts and preserve the original due date after a failed check or an unresolved second skill. Clear this override once ordinary assessed practice takes over or a valid check on a later day resolves the remaining gap. Use one effective due-date function for Today, Percorso, summary and queue. Check the local day, objective and latest attempt before committing. Keep successful days unique. Preserve the current 1, 3, 7 and 14-day policy as a baseline, including the two-day and required-skill checks for confirmation. Flag dates that fall beyond the exam and offer an earlier optional practice slot.

**Done when** a due, single-skill objective with one clean prior day moves three days forward after a clean second day. A failed quick check stays due after reload. A clean pass the next day unlocks the schedule again if no other gap remains. A hint, double submission, stale second tab or midnight transition cannot award extra credit. An error on application survives successful recall of a definition. Ordinary review, standalone study and interrupted sessions have regression tests.

## M4 · Return the subject grade while English feedback is running

**Depends on** M0 and M2’s language contract.

- Add independent `english` and `selection` model and reasoning preferences through [settings](https://github.com/Proibito04/folio/blob/05c27567fb01c58d5a6fc85ed408b81107250a5a/components/Path.tsx#L772-L855), [API validation](https://github.com/Proibito04/folio/blob/05c27567fb01c58d5a6fc85ed408b81107250a5a/app/api/path/route.ts#L25-L53), saved path and [model catalogue](https://github.com/Proibito04/folio/blob/05c27567fb01c58d5a6fc85ed408b81107250a5a/lib/auth.ts#L292-L331). Keep existing preferences when changing one role. Allow a distinct English model. If the selected model disappears, disclose the fallback and let the student change it. For the English role, show the effective choice and flag when it matches the grader.
- On a written English submission, freeze the original answer and allocate the attempt ID **before** dispatch. Start content grading and language correction concurrently. Give the subject grader the active scope, filtered rubric and relevant sources. It must award full credit for a complete in-scope answer even if optional facts are absent. Give the English reviewer the student’s text and minimum context, without the model solution. Its rewrite must preserve the student’s ideas.
- Show the grade as soon as it is ready. Save late English feedback only to the same attempt, even if the student has advanced. Buffer an early language result until the matching attempt exists. Neither service can overwrite the other. Keep the existing English mistake history. No English call for Italian answers or bare selections.
- Handle cancellation, partial errors and stale responses after a retry, pause, course reset or deletion. A language failure offers an independent retry. A subject failure cannot become a pass through English feedback. Keep generation concurrency bounded and prioritize interactive grading over background work.

**Done when** fake responses in both orders, timeouts, an interrupted request and a retry all preserve exactly one correct association per submission. Compare time to first usable grade and total usage with the existing combined request. Two calls may cost more. Record both outcomes.

## M5 · Highlight, annotate and return to the exact passage

**Depends on** M0. Can proceed independently of grading.

- Start with [lesson blocks](https://github.com/Proibito04/folio/blob/05c27567fb01c58d5a6fc85ed408b81107250a5a/components/Lesson.tsx#L305-L374) and the extracted source text. A selection offers a labelled colour palette, add or edit note, change colour, remove and jump back. Keep the last colour. Support keyboard use, touch and both themes. Make colour optional for conveying meaning.
- Store annotations per course with surface, source/page or part/block ID, revision, offsets, exact quote and short surrounding text. Keep them separate from `Page.details`, which feeds teaching prompts. A repeated quote must resolve unambiguously. If regeneration changes the passage, mark it for reattachment. Preserve notes locally when AI is off.
- Add a PDF.js text layer over the rendered page for selection on original PDFs. Re-anchor after zoom or resize. Keep the original viewer available. When no text exists, offer a page note and clearly label the limitation. Handle deletion, course restart and stale writes explicitly.

**Done when** two identical quotes on different pages retain different colours and comments after reload, changing theme or zoom does not move highlights, and editing a note never changes the source text or sends an AI request.

## M6 · Ask about a selection in context

**Depends on** M5’s anchors and M4’s model settings. **Evidence** [1].

- Add “Chiedi” to the selection menu. Display the quote and page or lesson block before sending. Allow a direct question, a simpler explanation or an example. Use the dedicated selection model. Keep the existing [answer clarification flow](https://github.com/Proibito04/folio/blob/05c27567fb01c58d5a6fc85ed408b81107250a5a/lib/generate.ts#L457-L480) available.
- Resolve the anchor on the server, verify course consent and source eligibility, and reconstruct context there. Include the selected passage and its current page, with a bounded window around the quote on long pages. For lessons, add validated block references during generation. For older lessons with only part references, label the context honestly and let the student pick a source page. Never invent a citation.
- Reject stale anchors and held-out exam sources on the server. Exclude unrelated notes, answers, grading keys and other courses. Treat page text as course data. In an active exercise respect the existing hint rules and mark relevant help as assistance. Give a clear message if the page cannot answer the question.
- Optional experiment after launch — “Interrogami su questo” creates one source-linked practice question for approval. Saving a highlight alone has no effect on mastery. Apply M1.1 to any question the student saves for practice.

**Done when** the fake provider receives only the intended quote and permitted context using the chosen model. Denied consent, an excluded exam, a stale quote or a switched course sends nothing. A source link reopens the right page.

## M7 · Build a statistics page that guides the next session

**Depends on** M0 and M3. Use [the existing history](https://github.com/Proibito04/folio/blob/05c27567fb01c58d5a6fc85ed408b81107250a5a/components/Course.tsx#L176-L210) and the [screen registry](https://github.com/Proibito04/folio/blob/05c27567fb01c58d5a6fc85ed408b81107250a5a/app/page.tsx#L29-L35). Extend the `Screen` type in `lib/client.ts`, add a dedicated navigation entry, and keep individual answers accessible.

| Student question | What to display | Action |
| --- | --- | --- |
| Can I use this later? | Correct first, unaided answers on fresh variants after at least three days, shown as a fraction with the period | Open missed variants |
| What needs work? | Due, overdue, confident mistakes and unresolved explanation/application gaps | Start a timed review filtered to that skill |
| Am I progressing? | Required work completed, distinct objectives covered and confirmed, plus unfinished recaps | Continue the earliest missing step |
| Where did my time go? | Active reading, new practice and separate review minutes, planned break and elapsed session length | Compare the 50 and 90 minute modes |

**Counting rules.** For the delayed score, select the first submission on a genuinely new item for the same objective and skill, at least three local calendar days after its most recent prior assessed practice. Include only graded, unassisted first submissions. Count partial and incorrect responses in the denominator. Exclude demo data, skips, retries, mere option shuffles and unknown provenance. Report assisted and repeated items separately. Show “Dati insufficienti” for an empty denominator. The date filter applies to the assessment. Earlier practice can precede the filter.

The current history checks for *any* earlier attempt at least three days ago. Keep that legacy measure labelled separately. Use explicit phase timing prospectively. Inline questions share the reading clock, so summing attempt durations would overcount. `Attempt.review` contains feedback. Use the attempt origin or a known completion matched by session ID to identify reviews. Separate current exam-scope results from the complete history and distinguish concept checks from application questions. Leave unavailable historical time splits unknown.

**Done when** fixed examples cover immediate retries, same-day repeats, interruptions, a fresh variant after three days, an intervening practice yesterday, assisted work and empty history. A student can go from a weak-skill row to the correct review in one action.

## M8 · Verify each release and tune the defaults

Verify scheduling, saved state and the complete student flow. Update the README for each release.

1. Before coding, read the installed Next.js guidance required by [AGENTS.md](https://github.com/Proibito04/folio/blob/05c27567fb01c58d5a6fc85ed408b81107250a5a/AGENTS.md). Use isolated worktrees, Node.js 22.18 or newer, `npm ci` and temporary SQLite data. Run `npm run check`, `npm test`, `npm run build` and `npm run test:e2e`. Update [the existing study flow tests](https://github.com/Proibito04/folio/blob/05c27567fb01c58d5a6fc85ed408b81107250a5a/tests/path.spec.ts#L405-L515) and test small screens, keyboard navigation, stale saves, legacy data and fake-provider failures.
2. Test the features included in each release. For M0–M3, walk through one complete module, one single part, a failed and a passed quick verification on separate topics and the next-lesson action. Lower the depth on an active course and verify M1.1 across the player, grading and due list, then undo. Add both English completion orders in M4, a highlighted passage and source navigation in M5–M6, and the statistics page in M7. Verify every change survives reload. Test an offline review with no provider call.
3. Collect timing and attempt data from M0–M2. For the first ten real study sessions, inspect planned versus observed minutes, unfinished core work, delayed accuracy with denominators, and quick-check passes followed by later errors. Compare like formats and topics. Use low counts as a signal to investigate. Avoid claiming a learning gain from a short personal pilot.
4. If sessions overrun, remove optional work and recalibrate per-format estimates before shortening essential teaching. If verification passes often lead to later errors, improve the distractors or use short recall. Try “Mostra opzioni” on a small subset of review questions [10]. Its published evidence is from vocabulary learning.
5. Keep changes in reviewed branches until release. [Pushing to main deploys automatically](https://github.com/Proibito04/folio/blob/05c27567fb01c58d5a6fc85ed408b81107250a5a/README.md#automatic-deployment). Preserve the previous build and a restorable database copy. Verify old courses open before enabling new writes.

## T3 handoff

T3 manages task assignment, model choice, parallelism and integration. Use the dependencies and acceptance tests in each milestone. Keep the application’s configurable AI roles separate from the tools used to build it.

Start with M0. M1 and M1.1 can proceed once the shared data model is agreed. Apply M1.1 to both M2 and M3 before releasing the study and review flow. For the second release, M6 needs M4 and M5, while M7 uses the data collected since M0. Run the relevant M8 checks whenever a milestone is integrated.

## Evidence and limits

The studies inform the product direction. The time split, depth presets, item counts, pass rule and three-day metric are design choices for Folio. Page links use the downloaded PDF’s page count. The companion Italian reading guide includes a Network Security example.

| ID | Research | Design implication |
| --- | --- | --- |
| 1 | [Dunlosky et al., 2013](https://doi.org/10.1177/1529100612453266) · [Review of learning techniques](https://acs.ist.psu.edu/ist521/dunloskyRMNW13.pdf#page=32) | Give retrieval and distributed practice priority. Use highlights as entry points for questions. |
| 2 | [Roediger & Karpicke, 2006](https://doi.org/10.1111/j.1467-9280.2006.01693.x) · [Test-enhanced learning](https://learninglab.psych.purdue.edu/downloads/2006/2006_Roediger_Karpicke_PsychSci.pdf#page=5) | Separate immediate performance from later recall. |
| 3 | [Cepeda et al., 2006](https://doi.org/10.1037/0033-2909.132.3.354) · [Distributed practice](https://wixtedlab.ucsd.edu/publications/wixted/Cepeda_et_al_%282006%29.pdf#page=17) | Consider how long the material must be retained. |
| 4 | [Latimier et al., 2021](https://doi.org/10.1007/s10648-020-09572-8) · [Spacing retrieval practice, author preprint in DOCX](https://osf.io/preprints/psyarxiv/kzy7u/download) | Spacing helps. The pooled result did not establish a general advantage for expanding over uniform intervals. |
| 5 | [Smith & Karpicke, 2014](https://doi.org/10.1080/09658211.2013.831454) · [Short-answer, choice and hybrid formats](https://learninglab.psych.purdue.edu/downloads/2014/2014_Smith_Karpicke_Memory.pdf#page=15) | Use several formats and check that retrieval succeeds. |
| 6 | [Little & Bjork, 2015](https://doi.org/10.3758/s13421-014-0452-8) · [Competitive alternatives](https://bjorklab.psych.ucla.edu/wp-content/uploads/sites/13/2017/01/LittleBjorkMC2014.pdf#page=11) | Ask the student to distinguish plausible alternatives. |
| 7 | [Butler & Roediger, 2008](https://doi.org/10.3758/MC.36.3.604) · [Corrective feedback](https://link.springer.com/content/pdf/10.3758/MC.36.3.604.pdf#page=10) | Correct misleading distractors explicitly. |
| 8 | [Pan & Rickard, 2018](https://doi.org/10.1037/bul0000151) · [Transfer across contexts](https://rickardlab.ucsd.edu/pdf/PR_2018.pdf#page=40) | Measure performance on new application and inference questions. Transfer varies by task. |
| 9 | [Yang et al., 2021](https://doi.org/10.1037/bul0000309) · [Classroom quizzing](https://metacog.bnu.edu.cn/pdf/articles/2020/YangLuoVadilloYuShanks2020.pdf#page=21) | Across 222 independent studies, quizzing helped on average. Feedback and format matter. |
| 10 | [van den Broek et al., 2023](https://doi.org/10.1037/edu0000810) · [Delayed display of options](https://dspace.library.uu.nl/bitstream/handle/1874/434234/Optimizing_Multiple-Choice_Questions_for_Retrieval_Practice_Delayed_Display_of_Answer_Alternatives_Enhances_Vocabulary_Learning.pdf?sequence=1#page=21) | Test a recall-first choice interface separately before applying vocabulary findings to technical subjects. |
