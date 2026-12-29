# Folio

A personal study planner built with TypeScript, Next.js, SQLite and PDF.js. Open [Folio](https://folio.edo) over Tailscale or [use the local address](http://127.0.0.1:3177) on the host.

## Private deployment

The `folio.service` systemd unit starts the production build on boot. Caddy serves `https://folio.edo` on the Tailscale interface and limits access to the owner's current Tailscale addresses. New devices may need an entry in the `folio.edo` block in `~/caddy/Caddyfile`. Clients need the same trusted Caddy root certificate as the other private sites.

All devices use the same SQLite library. Reload when switching devices to pick up saved changes. Manage ChatGPT connections on the host at `http://127.0.0.1:3177` because the authorization callback uses loopback. Reload the private site to use the connected account.

Run `systemctl status folio` to check the service. After local code changes, run `sudo systemctl restart folio`. It builds the new version first, and starts the previous one if the build fails. `journalctl -u folio` shows the build output. The installed unit matches [deploy/folio.service](deploy/folio.service) and uses the Node executable installed on this host. It enables the private origin with `FOLIO_ORIGIN=https://folio.edo`. Without that setting the API only accepts loopback hosts.

## Automatic deployment

Every push to `main` of the GitHub repository updates this host.

1. GitHub sends a signed webhook to `https://<host>.ts.net:10000/hooks/folio-github`. Tailscale Funnel makes that one path public and forwards it to `folio-webhook.service` on `127.0.0.1:3458`. Folio itself stays private behind Caddy.
2. [deploy/webhook.mjs](deploy/webhook.mjs) checks the HMAC signature, repository, branch and that the delivery is new. Then it writes a flag file. Nothing else from the request is used. It runs as a temporary user without access to the home folder.
3. `folio-deploy.path` sees the flag and starts `folio-deploy.service`, one deployment at a time. A push that arrives meanwhile is deployed next.
4. [deploy/autodeploy.mjs](deploy/autodeploy.mjs) fetches `main`, then installs and builds it in a separate copy. If that works, it backs up the database, fast-forwards this checkout, restarts `folio.service` and waits until `/api/state` answers.

A commit that does not build never reaches the running app. If the new version fails after the restart, the previous build and dependencies are restored. `main` stays on the new commit, ready for a fix. Pushes that change nothing the build uses, such as this file, update the checkout without a restart. A restart takes a few seconds and stops any lesson being generated.

A deployment stops without changing anything if this checkout has uncommitted or untracked files, is on another branch, or has commits that are not on GitHub. Work in a separate worktree, or commit and push.

### Set up

Run as the Folio user, with `sudo` and a signed-in GitHub CLI:

```sh
deploy/autodeploy.sh install OWNER/REPO
```

It creates the secret and a read-only deploy key, installs the units, opens the Funnel path and registers the key and webhook on GitHub. It can be run again at any time. Do so after changing a file in `deploy/` other than `build.sh` and `folio.service`, because the installed copies belong to root and a push does not update them. To change the secret, delete `/etc/folio-deploy/webhook.secret` first.

The secret, key and repository name are in `/etc/folio-deploy`, outside Git. A polkit rule lets the deployment restart `folio.service` and no other unit.

### Logs and recovery

```sh
journalctl -u folio-webhook         # deliveries received
journalctl -u folio-deploy          # deployments
systemctl status folio-deploy       # result of the last one
sudo systemctl start folio-deploy   # deploy the current main now
```

- **After a failed deployment**, fix the cause and push, or start `folio-deploy` again. **Redeliver** on GitHub is ignored if the delivery had already been accepted.
- **After a push while the host was offline**, start `folio-deploy`. GitHub does not send missed deliveries again on its own.
- **To undo a version**, run `git revert` and push. Do not force-push: a rewritten `main` is refused.
- **To restore the database**, stop `folio`, move `.data/folio.sqlite` and its `-wal` and `-shm` files elsewhere, copy a backup from `/var/lib/folio-deploy/backups` to `.data/folio.sqlite` and start `folio`. The last three are kept.

### Turn it off

`deploy/autodeploy.sh disable` stops both units, closes the Funnel path and deactivates the webhook. Folio keeps running. Run `install` to turn it on again. To pause it only until the next boot, run `sudo systemctl stop folio-deploy.path folio-webhook`.

## Start a standalone copy

Use Node.js 22.18 or newer with npm. From this directory run

```sh
npm ci
npm run dev
```

For a production build on the same computer, stop the development server and run `npm run build` followed by `npm start`. Both servers listen on the loopback address. No API key, account or separate database server is needed to study locally.

## Try a session

1. Open **Today**. The first course is a sample with 12 topics, five labeled sample attempts and an exam 24 days after first launch. Choose 5, 15, 30 or a custom number of minutes. Expand a plan row to check its sources.
2. Select **Start session**. The 15-minute sample opens with a review question about reading one report. Try “Read-only access to that report until the end of the day.” The next two activities cover independent safeguards and limiting access to the intended service.
3. **Pause** interrupts the session, and **Save and exit** also returns to Today. **Resume session** restores your step, draft and studied time. Use **Study history** to inspect answers and feedback. A sample attempt is labeled in the history and excluded from personal study time and the delayed variation statistic.
4. Select **Create your own** or use the course selector to start with a clean history. Set the date, usual daily minutes and exam format. You can switch courses at any time.
5. In **Course settings**, **Start course over** keeps the settings and materials and clears topics, lessons, sessions and answers. **Delete course** also removes its PDFs. Neither can be undone.

The sample explanations and examples were written for the MVP. Page 27 and 32 are illustrative references from the supplied plan. The original course slides and exercise PDF were unavailable.

## Course materials

- In **Course → Add material**, choose a material type, then select or drop one or more PDFs (up to 64 MB each). You can rename or remove individual files before saving. Each PDF becomes a separate source. If an upload fails, you can retry it independently. You can also paste text separated by blank lines.
- Text is extracted in the browser one page at a time. Open a source to inspect a paragraph, read the original page or add a transcription or diagram description. Image and layout detection are heuristic. There is no OCR.
- Notes and instructor solutions support grading. An optional syllabus sets scope. **Topics to study** lists what you should be able to explain or apply at the exam. Sessions, reviews and progress follow it. From PDFs it starts as a rough draft with about one topic per slide, which **Percorso** replaces with modules. Check topics marked **Missing material** and **Outside syllabus**. Expand and edit a topic to change its chapter, outcome, references, prerequisites, time or skill coverage. Use **Merge into** to combine duplicates.
- Complete past exams need a unique identifier such as the date and time slot. Matching text or a repeated identifier is counted once. Standalone exercises and recalled questions influence practice format separately. Counts describe uploaded exams only. Automatic topic and question matching may need corrections, especially with multi-column documents.
- Set one paper or unseen exercise aside **during import**. Its contents stay out of scheduling, matching, exam frequencies and generated lessons. Click that material to begin a timed mock. Its deadline survives closing the app. Review your submitted answers manually against the instructor’s solutions. A new mock replaces the previous mock response set for that course.

## Study path

**Percorso** turns slides and notes into a course of one- or two-part modules. Its screens and content are in Italian, with technical terms in English. It needs a connected ChatGPT plan.

Each reading and exercise in an active lesson or review has its own URL. Use your browser’s **Back** and **Forward** buttons to revisit steps with your latest drafts and feedback, even after a reload.

During an exercise or review, **Mostra la teoria** opens the saved lesson for the topic. In standalone sessions, use **Show theory**. Your draft and selections stay in place. Opening the theory before submitting counts as help for that exercise. Reading it after submission leaves your result unchanged.

1. **Authorise the course once.** Folio then sends its slides (text and page images) and your answers without asking each time. Papers that are set aside are never sent. Withdraw permission in **Impostazioni IA**.
2. **Review the outline.** Folio follows the lectures in your materials. A short lecture can use a single part. Longer ones can span two parts or several modules with their own study sessions. In **Modifica**, use **Unisci alla lezione precedente** to bring neighbouring modules together. Give them different lecture names to separate them again. The same index appears in **Course**. **Integra pagine mancanti** requests an outline only for pages that have neither an objective nor a reason for exclusion. The first approval replaces the per-slide draft and closes an open standalone session. Regrouping an existing course preserves its lessons and answers.
3. **Generate the modules you need.** Tap **Genera il modulo** on as many as you like. Folio writes two at a time and keeps the others in line, where you can still remove them. Each lesson is told what the others cover, so topics are not repeated. Choose the exercise language before generation. Folio estimates 35 minutes of reading and 15 of practice for a single part. For a full module, it estimates 28 minutes of reading and 12 of practice per part. When you finish part A, you can select **Inizia la parte B** immediately, take an optional ten-minute break or leave part B for later. Both formats use the same core questions. A single written recap is separate from required progress, and short conceptual lessons can finish early. Blocks marked **Oltre le slide** come from the model, not from your material.
4. **Answer.** Each new chapter has one short question in its first reading. Each part includes a test with five single-answer and five multiple-answer questions. Submit all ten together to see your score. Incorrect and partially correct answers show an explanation below the question. For choices, you also see the letter, text and reason for each correct option. Use **Vai al primo errore** to jump from the score to the first question to review. The test counts as one exercise. For older modules, choose **Aggiungi test da 10 domande** in **Percorso** to add the new checks and tests while keeping your notes and answer history. The app grades choices, gaps, matching and ordering locally. The model checks written answers against criteria fixed in advance. **Scelta con motivazione** asks for one short sentence and shows a concise example when you reveal the solution. Written answers can be given in English. Language feedback is separate and never changes the verdict.
5. **Leave when you need to.** **Salva ed esci** pauses the lesson and returns to Today. Your step, draft, selected options, hints and studied time are saved, and **Continua** on Today or **Riprendi lezione** on Percorso picks up from there. **Interrompi la lezione** (or **Interrompi il ripasso**), at the bottom, asks first. **Sì** ends it and goes back to the path. Corrected answers and studied time stay, but your step and anything not yet corrected are dropped, and the lesson starts from the beginning next time. **No** goes on with the lesson. **Metti in pausa** pauses it and stays on Percorso. An explicit interruption cancels pending requests. Moving to another step, finishing normally or taking the optional break lets a late correction return to the original submission. Saving an active exercise pauses it with its draft and cancels in-flight work.
6. **Ask about an answer.** Tap **Più semplice** or **Fammi un esempio**, or type a question under the feedback. The teaching model gets the exercise, your answer, the relevant course excerpts and up to four previous exchanges. You can ask general questions too. Folio asks the tutor to distinguish outside knowledge from your course material and to give hints while the solution is hidden. Follow-ups stay on the current answer screen and do not change your grade.
7. **Revisit English mistakes.** When a correction is available, **Errori di inglese** on Today and Percorso lists the original phrase, the correction and the reason. Expand an entry to see your full answer with only the listed corrections applied. Corrections stay with the course’s answer history, including earlier tries.
8. **Review.** A completed lesson turns green. Amber takes priority when a review is due or a mistake is still open. The row shows when to review it. The weakest exercise of the day counts for its topic, and mistakes you were sure about come back first.

**Download lessons as PDF.** Use **Scarica PDF** in **Percorso** for several modules, or **PDF** on a single one, to study offline or print. The file holds the lessons with their figures, an index with links and, if you want them, the exercises with their solutions at the end. Questions reserved for reviews are left out so that they are still new when a review asks them. Reading or answering on paper does not change your progress. The server lays out [app/print](app/print/page.tsx) and prints it with the Chromium installed on the host. Set `FOLIO_CHROMIUM` if it is in an unusual place. That browser can only reach Folio, and nothing is sent to OpenAI.

**After changing a topic’s depth**, use **Genera verifiche mancanti** in **Percorso** to restore missing practice across the course. Folio keeps compatible questions, readings and answer history. If you start a lesson before the update, **Verifica in attesa** lets you request the missing questions there. You can retry an interrupted update without repeating the work already saved.

**Figures from your PDFs.** When a diagram or image helps explain a topic, a model that accepts images can select the relevant area of a slide and describe it in the lesson. Tap the figure to open the full page and zoom in. You can highlight the caption like any other passage. If the model cannot read images, Folio continues with text. Existing lessons keep their original content.

Models only return JSON, defined in [lib/path-schema.ts](lib/path-schema.ts). Folio sets budgets and exercise slots when the module enters the queue. The lesson model writes the explanation, and the exercise model fills the slots. Validation keeps accepted work and retries only the missing requirements. Choose a model and reasoning level for lessons, exercises, grading, English and selection questions in **Impostazioni IA**. The levels offered are the ones the account’s model catalogue lists and the Responses API accepts. Prompts are in [lib/prompts.ts](lib/prompts.ts). Generation runs inside the server process. After a restart, finished parts are kept and you can request the remaining parts, including queued modules, again.

## How scheduling works

Each day before the exam is a potential session. Folio reserves a share of the estimated time needed for first attempts and brings prerequisites forward. When the schedule is too tight, Today shows the minutes missing and the first topics at risk. Try shorter activities or change the usual daily time.

The planner uses your actual first-attempt times to adjust estimates unless you override them. Mistakes and assisted answers get priority. Correct answers are due again after one day, then after 3, 7 and 14 days of successful unaided practice. For two-skill topics, both explaining and applying must be demonstrated. Two unaided successes on different days are required for confirmation. Ungraded work has no effect on a correct streak. The intervals and minute estimates are pilot assumptions.

Guided lessons, reviews, quick checks and standalone sessions stay open until you choose to advance, pause or finish. The clock counts active study time, including time spent thinking with the page visible. It stops while paused or hidden. Only timed mock exams have a time limit.

The [study clock](lib/lesson-clock.ts) runs in the browser and saves every 30 seconds, when the page is hidden or closed, and at every step. After a reload or a failed save it continues from the last second studied. If another device saved first, the later time of the same lesson is kept. Conflicting answers still ask you to reload.

### Lesson states

A guided lesson or review is saved as `place`, a standalone session as `session`. Both use the same states, stored in SQLite with the course:

| State | Saved as | Leaves it |
| --- | --- | --- |
| Not started | no `place` or `session` | Start creates one with a new `id` |
| Active | `paused` missing or `false` | Pausing sets `paused: true`, finishing or interrupting removes it |
| Paused | `paused: true` | Resuming sets `paused: false`, interrupting removes it |
| Finished | removed, its time added to `studied` and an entry to `completions` | |
| Interrupted | removed, its time added to `studied` and an interrupted entry in `runs` | |

**Salva ed esci** or **Metti in pausa** pauses a guided lesson or review. **Pause** or **Save and exit** pauses a standalone session. Pausing saves the exact active time (`place.seconds` or `session.elapsed`) in the same write as `paused`. The lesson clock runs only in the active state. Nothing adds time while `paused` is true, and a pause from another device also stops the clock at the time saved there. `stepStarted` is on that same clock, so the time of one answer also excludes pauses. Resuming stays disabled until the pause is saved. If saving fails, **Retry** sends it again. The server rejects negative times and malformed flags, and a save from an older revision cannot undo a pause.

Each entry in `completions` has the `id` of the lesson, its kind, title and day, and `seconds`, the active time before and after any pauses. It is written in the same save that closes the lesson, and only while that lesson is still open, so finishing twice or retrying a save cannot count it again. **Study history** lists them under **Completed lessons**. Lessons finished before this was saved have no entry. Their answers and progress show as before.

## Optional ChatGPT access

1. Open **Settings → Continue with ChatGPT**. Select your account and workspace and review the separate permission to use your plan.
2. Check for **ChatGPT plan usage enabled** and choose **Test connection**. This sends a short confirmation request with no study data. A successful response displays its model and text.
3. **Suggest with ChatGPT**, **Generate with ChatGPT** and **Check with ChatGPT** show the exact course payload for approval. Generation is on demand. The topic preview includes up to 30 readable pages with 2,000 characters each. Remaining pages use local extraction. Lessons use up to five supporting excerpts and two question examples. An interrupted or invalid response cannot count as success.
4. In a standalone Study session, an incorrect answer shows the explanation below the question, even offline. Open **Review the example** to see a worked example. With a connected plan you can also ask a follow-up. Review the request before sending it.

Folio uses [OpenAI’s loopback sign-in flow](https://developers.openai.com/siwc/token-sharing-open-source/sign-in) and the [streaming Responses API](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference). Review [workspace permissions and plan usage](https://help.openai.com/en/articles/20001542-using-your-chatgpt-plan-in-other-apps-and-sites) for account requirements. There is no separate API billing fallback. The offline tutor uses curated questions for the sample and source-based recall, multiple choice and true/false variations for imported text. It may leave unfamiliar paraphrases ungraded. Use optional model feedback for nuanced open-ended answers and check its reasoning against the source.

## Local data

Keep this app private. Anyone with access can use the same course library and any connected plan. Changing the connected ChatGPT account does not partition study data. The SQLite database at `.data/folio.sqlite` stores PDFs, page images, material text, generated lessons, sessions and answers. The server stores its OAuth registration and tokens separately in `.data/connections.json` with owner-only permissions. Files are local and unencrypted. Keep that folder private. For a course backup, stop the server before copying `folio.sqlite` and any accompanying SQLite journal files. Use the `FOLIO_DATA` environment variable to choose a different data directory.

## Checks

```sh
npm run check
npm test
npm run build
npm run test:e2e
```

Browser tests use separate local production servers on ports 3178, 3179 and 3181–3185 with temporary SQLite storage. All guided suites use a stand-in for ChatGPT ([tests/fake-openai.mjs](tests/fake-openai.mjs)), so tests never use a real plan. They use system Chromium at `/usr/bin/chromium` if present. Otherwise install the Playwright browser with `npx playwright install chromium`. PDF tests generate their own slide deck. Authentication tests use synthetic tokens and simulated network responses. Use the in-app connection test to verify an authorized live workspace.

## Appearance

**Settings → Appearance** switches between System, Light and Dark. System is the default and follows the device. A choice is saved in that browser (`folio-theme` in local storage), so each device can have its own, and it applies at once in other open tabs. A short script in [app/layout.tsx](app/layout.tsx) sets it before the first paint.

Colors in the stylesheets are written `light-dark(light, dark)`, mostly as variables at the top of [app/styles.css](app/styles.css). Give any new color both values. The build adds a fallback for browsers without `light-dark()`.

The photos on Today, in the course menu and above ChatGPT sign-in change at 06:00, 12:00, 18:00 and 22:00 in the browser’s local time. See [Artwork](ARTWORK.md) for the four photos and the original illustration.

## Guided study updates

The [implementation log](ROADMAP.md) tracks releases and verification. New guided sessions snapshot their steps and estimates in the notebook. The active clock charges each interval once, including inline practice. Session records include elapsed time, missed requirements and interruptions. Attempt origin distinguishes study from review. Old paused sessions retain their original ordering and unknown historical time splits stay unknown. SQLite stores these additive fields in existing JSON columns. See [generation contracts](docs/generation.md).

Today, Percorso and the finish screen pin the next study action independently of reviews. A partially answered part offers just its missing work. The original part button restarts the entire lesson. Solutions open below the same keyboard-accessible control.

In **Percorso → Priorità d’esame**, paste advice or a table of page ranges and scores, or use the frequency of topics across uploaded past papers. Select a document for page numbers. Matching runs locally unless you choose **Interpreta con ChatGPT** for free-form advice. Review the proposed scores (1–10) and depths, edit or deselect individual rows, then approve before generating a module. You can undo the batch or edit a topic later.

Set the depth once per part with **Profondità**. Select a topic to edit its score, give it its own level or choose **Come la parte** to restore the default. **Troppo specifica** changes only its topic, with a preview and undo. **Segnala errore** records a separate private report. Preferences do not erase existing bodies or historical attempts. See [scope and review](docs/scope-review.md).

Choose an estimate of **5, 10 or 15 minutes** to set how many questions Folio selects for a review. Take as long as you need to answer them. “Già ripassato?” uses a short saved item on the unresolved skill. A first, unaided success can defer it once per local day. An unresolved skill, hint, failed check or skip keeps the original due date. A new review variant requires an explicit request.

**Impostazioni IA** supports distinct English and selection models. Written English answers start two concurrent checks. The grade is available independently. When language feedback fails or was interrupted, choose **Riprova solo inglese** on the answer or in history. See the [synthetic benchmark and its limits](docs/generation.md).

Select text in a lesson, extracted material or the PDF viewer to highlight, annotate and return to it later. Notes stay separate from the pages used for generation. See [using annotations](docs/annotations.md).

**Chiedi** previews the selected passage before sending authorized context. **Interrogami su questo** creates one question for explicit approval. It enters the reserve as already previewed. No note or question adds mastery by itself. See [context, limits and consent](docs/annotations.md).

**Statistiche** shows delayed first-attempt accuracy, gaps by skill, remaining work and time by phase. Use the local **Prova personale** panel to inspect the first ten study sessions. See [definitions and pilot protocol](docs/statistics.md).

The review experiment asks students to recall an answer before revealing choices for about one in five eligible items. It does not award credit for revealing options. Existing review queues, quick verifications and lessons are unchanged. The [release report](docs/VERIFICA.md) records the automated checks, browser captures, data compatibility and the limits of the synthetic measurements.
