# Execute: 05-api

Paste this entire file as the first message of a new Agent session (Option A),
or run it from Plan Build (Option B). Either way, this file is the step.

PLAN: [docs/plan.md](../plan.md)
Read first: goal, decisions (API list, `VisitView`, formulas, seeds, no-key behavior), wave graph, this step's paragraph.
Do not read other prompt files. Do not restate repo rules or skills.

STEP: 05-api
WAVE: C, parallel with 06-docker
DEPENDS ON: 02-rules and 03-llm done

NEEDED:
- Already in the repo:
  - `server/server.js`: a minimal app with a `// routes: step 05-api` marker
  - `server/options.js`: `defaultOptionList`, `parseOptionList`
  - `server/followup.js`: `followUps`, `isReady`, `visitStatus`, `canFinalize`, `appendAnswer`, `scorePicks`
  - `server/llm.js`: `getClient`, `model`
  - `server/extract.js`: `extractSurvey`
  - `server/cache.js`: `cachedExtract`, `fileStore`, `memoryStore`
  - `server/incremental.js`: `textDelta`, `mergePicks`, `changedFields`
  - `server/mock.js`: `generateMock`
  - `samples/home-{1,2,3}/transcript.txt`
- Read after the plan: those modules' exports, and the old storage helpers in git (`git show HEAD~1:server.js`, or the commit before 01: `newVisit`, `getVisit`, `writeVisit`, `update` queue, `clean`, `fail`).
- Env / secrets: `DATA_DIR` (default `server/data`), `OPENAI_API_KEY` and `OPENAI_MODEL` (both optional).
- Out of scope unless listed: changing any formula module. If one is wrong, report it; do not patch it here.

OWNS: `server/server.js`, `server/server.test.js`
MUST NOT TOUCH: `server/options.js`, `server/followup.js`, `server/incremental.js`, `server/extract.js`, `server/cache.js`, `server/mock.js`, `server/llm.js`, `web/**`, Docker files, any `package.json`, the lockfile.

DELIVERABLES:
- Storage: `data/visits/<uuid|home-N>/visit.json` with atomic writes and a per-visit update queue, ported from the old code. The option list lives in `data/options.json` and falls back to `defaultOptionList`. A visit stores `{ id, title, lang, synthetic, createdAt, text, truth, survey, answers: [], finalizedAt: null, optionSnapshot }`, where `optionSnapshot` is the option list its picks were made against. The cache store is `fileStore(DATA_DIR/cache)`.
- Incremental runs (handlers pick the input; they never re-implement the rules). Every extraction goes through `cachedExtract(...)` and is merged with `mergePicks(old, new, { from, at })`, which sets `survey.lastRun = { mode, chars, fields }`:
  - **Create and mock:** a full run over the whole text with mode `full`.
  - **Text update:** `d = textDelta(old, new)`. If `d === ''`, nothing is analysed and the visit view is returned unchanged. If `d` is a string, only `d` is analysed (mode `delta`). If `d` is null, run a full extraction and replace the items instead of merging.
  - **Follow-up or correction:** only the answer text is analysed (mode `delta`). Analyse it against the full option list so incidental facts are picked up too; `from` is `followup` or `correction` (correction when the field already had a value).
  - **Refresh:** `changedFields(visit.optionSnapshot, current)` decides the work. Drop the removed fields, analyse the full text against a sub-list of only the added and changed fields (mode `fields`), and update `optionSnapshot`.
  - A cache hit sets the mode to `cache_hit`.
- `present()` also sets `survey.staleFields` (added plus changed from `changedFields`) so the UI can offer Refresh.
- `present(visit, optionList)` builds the `VisitView`. It adds `followUps(survey.items, optionList)` and `status: visitStatus(visit, followUps)`, plus `score: scorePicks(...)` only when `truth` exists, and leaves `truth` out of the response. The list route returns `status` and `openFollowUps` (the required count), sorted `needs_followup`, then `ready`, then `finalized`, newest first within each group.
- Every route in the plan. Limits: text up to 20000 characters, title up to 120. Create, text update, follow-up answers and refresh follow the incremental runs above via `app.locals.extract(input, list, { client: getClient(), model: model(), store })`. The follow-up route accepts any `fieldId` in the current option list, so it handles gaps and later corrections (404 `field_not_found` otherwise). It calls `appendAnswer`, pushes `{ fieldId, answer, at }` to `answers`, and analyses only the answer. Text, follow-up and correction routes return 409 `visit_finalized` when `finalizedAt` is set. `POST /finalize` computes the status and returns 409 `not_ready` unless `canFinalize(status)`, then sets `finalizedAt`. `POST /reopen` clears `finalizedAt`. Both return `VisitView`. The mock route calls `generateMock`, then extracts, then saves with `synthetic: true` and the truth. Export sends a `survey-<id>.json` attachment with `{ schemaVersion: '2.0', visit: VisitView, optionList }`.
- Seeds: `initialize()` creates `home-1..3` from the transcripts on first start, titled "Sample Home N", and extracts them with the stub so startup never calls the network. Later edits and follow-ups are analysed incrementally with OpenAI when a key is set.
- OpenAI errors map to 502 `extraction_failed` without leaking the message. The key never appears in logs or responses.
- `server/server.test.js` (supertest is not installed, so start `app.listen(0)` and use `fetch`) with a temp `DATA_DIR` and no key. Cover:
  - seeds are listed
  - create returns a stub `VisitView` with `followUps`
  - a follow-up answer that names an option fills that field and is recorded in `answers`
  - finalize while `needs_followup` gives 409 `not_ready`
  - after filling the required fields, finalize succeeds, then a follow-up gives 409 `visit_finalized`, and after reopen a correction to an already-filled field changes its value
  - incremental behavior, with an injected counting stub so the test can assert what text was analysed:
    - a follow-up analyses only the answer text, and the earlier picks survive
    - appending to the text analyses only the appended part
    - re-saving identical text makes no call
    - after adding a field to the option list, refresh analyses only that field and `staleFields` becomes empty
    - expose `app.locals.extract` (default `cachedExtract`) so tests can wrap it
  - an invalid option list gives 400
  - mock gives 503 `openai_key_required`
  - an unknown visit gives 404

VERIFY: `pnpm --filter server test`
COMMIT: `git add server/server.js server/server.test.js && git commit -m "Add visit, option list, follow-up, finalize, mock and export API"`

After COMMIT, do not push. The last line of the agent reply is: Ready to push
