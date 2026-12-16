# Plan: Text + option list extraction with OpenAI, React UI, Docker

## Goal

The installer gives text (a visit transcript or notes) and the app has an **option list**: survey fields, each with allowed answers. OpenAI reads the text and picks exactly one allowed option per field, or none, with the quote it used. Fields with no answer become follow-up questions. The installer answers in text and the model extracts again. OpenAI can also generate synthetic mock visits for demos, and those are scored against the answers they were built from. Express API plus React (Vite + TypeScript) in a pnpm workspace, shipped with Docker and `docker compose`. Budget: 40 minutes.

The old proof of concept (photos, quality checks, floor plan, memo audio, ZIP) is not carried over. Git history keeps it.

## Decisions

Screens (EN/DE toggle; the old UI layout is not a constraint):

- **Visits** (`/`): the installer starts a visit by pasting or uploading `.txt` text with a title, opens a seeded sample, or clicks "Generate mock visit". Success: the visit opens with fields already extracted. Next: Review.
  Renders `GET /api/visits` -> `[{ id, title, lang, synthetic, createdAt, status, openFollowUps }]`. Visits that need follow-up are listed first so they can be picked up later.
- **Review** (`/visits/:id`): the installer reads the text next to the extracted fields (picked option, or "not found", plus the quote) and answers follow-up questions. They can answer now or come back days later when the customer sends the right data. Any field can also take a correction, not only empty ones. Success: the status goes from "Needs follow-up (N)" to "Ready to finalize", and after Finalize it shows "Finalized" with the date. Synthetic visits also show "x/y match". Next: download the final JSON, or Reopen if more correct data arrives.
  Renders `VisitView`.
- **Option list** (`/options`): the installer or office edits the option list as JSON. Success: "Saved: N fields". Next: back to a visit and click Refresh, which analyses only the changed fields.
  Renders `OptionList`.

Shapes:

- `OptionList = { fields: [{ id, label: { en, de }, required: boolean, options: string[] }] }`. Every field is a choice. Free-text fields are out of scope; the visit title holds the address.
- `Item = { value: string | null, quote: string | null, from: 'text' | 'followup' | 'correction', at }`, where `value` is one of the field's options or null.

Incremental analysis (cache old data, analyse only what changed):

- Old picks are kept on the visit. A run sends only the new data to the model, and the result is merged into the kept picks:
  - **Follow-up or correction:** only the answer text is analysed.
  - **Text edit:** if the new text extends the old one, only the added part is analysed; any other edit runs a full extraction.
  - **Option list change:** only the added or changed fields are analysed, over the full text, and removed fields are dropped.
- Merge rule: a non-null pick from the new data replaces the old pick; a null keeps the old pick.
- A result cache keyed by `sha256(model + schema + text)` in `DATA_DIR/cache/` means identical input never calls OpenAI twice.
- `survey.lastRun = { mode: 'full' | 'delta' | 'fields' | 'cache_hit', chars, fields }` is shown in the UI so it is visible what was actually analysed.
- `VisitView = { id, title, lang, synthetic, createdAt, text, survey: { provider: 'openai' | 'stub', model, extractedAt, items: { [fieldId]: Item }, lastRun, staleFields: string[] }, followUps: [{ fieldId, required, question: { en, de }, options }], answers: [{ fieldId, answer, at }], status: 'needs_followup' | 'ready' | 'finalized', finalizedAt: string | null, score: { correct, total } | null }`
- A finalized visit is read-only: text, follow-up and correction routes return 409 `visit_finalized` until it is reopened.

API (Express, file storage in `DATA_DIR` reusing the current `getVisit` / `writeVisit` / `update` queue):

- `GET /health`
- `GET /api/options` and `PUT /api/options`
- `GET /api/visits` and `POST /api/visits { title, text, lang }`
- `POST /api/visits/mock { lang }`
- `GET /api/visits/:id`
- `PUT /api/visits/:id/text { text }`, which analyses only the changed part (see "Incremental analysis")
- `POST /api/visits/:id/followups { fieldId, answer }`, which works for any option-list field (fill or correct), appends the answer to the text, records it in `answers`, and analyses only the answer
- `POST /api/visits/:id/refresh`, which analyses only the `staleFields` (option-list fields added or changed since the visit's snapshot)
- `POST /api/visits/:id/finalize`, which returns 409 `not_ready` unless `canFinalize`, and `POST /api/visits/:id/reopen`
- `GET /api/visits/:id/export`, which returns a JSON attachment including `status`, `finalizedAt` and `answers`

Formulas (each in its own module; the API and UI call them, never redefine them):

- `server/options.js`: `defaultOptionList`, and `parseOptionList(input)`, which validates the list and throws `invalid_option_list`.
- `server/followup.js`:
  - `followUps(items, optionList)`: every field with a null value, with a templated EN/DE question and its options
  - `isReady(followUps)`: no required follow-ups left
  - `visitStatus({ finalizedAt }, followUps)` returns `'finalized'` when `finalizedAt` is set, otherwise `'ready'` or `'needs_followup'`
  - `canFinalize(status)`: only `'ready'` can be finalized
  - `appendAnswer(text, field, answer)`, where `field` is any option-list field so corrections work too
  - `scorePicks(items, truth)`
- `server/incremental.js` (pure):
  - `textDelta(oldText, newText)` returns the appended part, or null when a full run is needed
  - `mergePicks(oldItems, newItems, { from, at })` applies the merge rule
  - `changedFields(oldList, newList)` returns `{ added, changed, removed }` by comparing field ids and option sets
- `server/cache.js`: `cachedExtract(text, optionList, { client, model, store })` wraps `extractSurvey` with the sha256 file cache and reports `cache_hit`.
- `server/llm.js`: `getClient()`, which returns an OpenAI client when `OPENAI_API_KEY` is set and null otherwise. The model comes from `OPENAI_MODEL` (default `gpt-4o-mini`).
- `server/extract.js`:
  - `buildSchema(optionList)`: a strict JSON schema with an `enum` of options plus null per field
  - `extractSurvey(text, optionList, { client, model })`
  - `normalizePicks(raw, optionList)`: drops any value not in the list
  - `stubExtract(text, optionList)`: offline matching on option text, used when there is no key and in tests
- `server/mock.js`: `pickTruth(optionList, random)` chooses options and leaves about 2 fields blank. `generateMock(optionList, { client, model, lang, random })` returns `{ title, text, truth }`; OpenAI writes a realistic transcript that mentions only the truth values.

OpenAI is the user's choice for this version. Without a key the app still runs: extraction uses `stubExtract` and the UI shows "Offline matcher, set OPENAI_API_KEY". Mock generation returns 503 `openai_key_required` and the button explains why. Mock visits are always labelled "Synthetic".

Seeds: on first start, `samples/home-{1,2,3}/transcript.txt` become sample visits; their photos and `sample.json` are deleted.

Parked: photos, floor plan, audio transcription, authentication, per-visit option list versions.

Runtime: Node 24, pnpm 12.10.0. Compose has two services. `api` runs Express on internal port 3000 with the `data:/data` volume and an optional `.env` providing `OPENAI_API_KEY` and `OPENAI_MODEL`. `web` is nginx on `8080`, proxying `/api` and `/health` to `api:3000`.

## Waves

```
Wave A: 01-workspace
Wave B: 02-rules || 03-llm || 04-web
Wave C: 05-api || 06-docker
Wave D: 07-readme
```

- `01-workspace`, wave A, depends on nothing. Owns root `package.json`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `.gitignore`, `server/**` (moves and deletions plus a minimal `server.js`), and the `web/` scaffold config.
- `02-rules`, wave B, depends on 01. Owns `server/options.js`, `server/followup.js`, `server/incremental.js` and their tests. Runs in parallel with 03 and 04.
- `03-llm`, wave B, depends on 01. Owns `server/llm.js`, `server/extract.js`, `server/cache.js`, `server/mock.js` and their tests. Runs in parallel with 02 and 04.
- `04-web`, wave B, depends on 01. Owns `web/src/**` and `web/index.html`. Runs in parallel with 02 and 03.
- `05-api`, wave C, depends on 02 and 03. Owns `server/server.js` and `server/server.test.js`. Runs in parallel with 06.
- `06-docker`, wave C, depends on 01 and 04. Owns `server/Dockerfile`, `web/Dockerfile`, `web/nginx.conf`, `docker-compose.yml` and `.dockerignore`. Runs in parallel with 05.
- `07-readme`, wave D, depends on all earlier steps. Owns `README.md` and `.env.example`.

Only 01 touches dependencies and the lockfile. It adds `openai` and removes `sharp` and `fflate`.

## Run

Both options use the same files. Do not start a wave until the previous wave is done.

- **Option A, separate Agent sessions:** open one new Agent chat per step and paste the entire matching `docs/prompts/<id>-<slug>.md` as the first message. Steps in the same wave may run in parallel.
- **Option B, Cursor Build:** build this plan's todos in wave order. Each todo says: read [docs/plan.md](plan.md), execute only its prompt file, and stop at that prompt's VERIFY / COMMIT.

## Steps

- **01-workspace** ([prompt](prompts/01-workspace.md)): pnpm workspace with `server/` and a Vite react-ts `web/`. Delete the photo, legacy UI and evaluation code. `server.js` shrinks to `/health` so every step has a green baseline.
- **02-rules** ([prompt](prompts/02-rules.md)): the option list (default plus validation) and the pure follow-up, readiness, status/finalize and score rules, and the incremental rules (`textDelta`, `mergePicks`, `changedFields`), with tests.
- **03-llm** ([prompt](prompts/03-llm.md)): the OpenAI client, structured-output extraction constrained to the option list, the offline stub, the sha256 result cache and mock generation. Tests use a fake client, so no network is needed.
- **04-web** ([prompt](prompts/04-web.md)): the Visits, Review and Option list screens against the shapes above.
- **05-api** ([prompt](prompts/05-api.md)): routes (including finalize, reopen and refresh), persistence of answers, status and the option-list snapshot, incremental runs (delta, fields or full, merged via `mergePicks`), and seeds. Handlers call the formula functions.
- **06-docker** ([prompt](prompts/06-docker.md)): two images, compose, and the nginx proxy.
- **07-readme** ([prompt](prompts/07-readme.md)): run and develop instructions, the OpenAI key setup, and honesty notes.
