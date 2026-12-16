# Execute: 04-web

Paste this entire file as the first message of a new Agent session (Option A),
or run it from Plan Build (Option B). Either way, this file is the step.

PLAN: [docs/plan.md](../plan.md)
Read first: goal, decisions (screens, shapes, API list, no-key behavior), wave graph, this step's paragraph.
Do not read other prompt files. Do not restate repo rules or skills.

STEP: 04-web
WAVE: B, parallel with 02-rules and 03-llm
DEPENDS ON: 01-workspace done

NEEDED:
- Already in the repo: the Vite react-ts scaffold in `web/` with the dev proxy to `:3000`.
- Read after the plan: `web/vite.config.ts` and `web/src/main.tsx`. The API is built in parallel by 05-api, so code against the plan's shapes and routes.
- Env / secrets: none.
- Out of scope unless listed: the server, Docker and new dependencies (no router or UI kit; use simple hash routing and React state).

OWNS: `web/src/**`, `web/index.html`
MUST NOT TOUCH: `server/**`, `web/package.json`, `web/vite.config.ts`, the lockfile, Docker files.

DELIVERABLES:
- `web/src/api.ts`: types `OptionList`, `Item`, `VisitView` and `VisitSummary` exactly as in the plan, plus fetch wrappers for every route in the plan. Errors expose the server's `{ error }` code.
- `web/src/copy.ts`: EN/DE UI strings and a language toggle stored in localStorage.
- **Visits** screen:
  - the list with a "Synthetic" badge, a status badge ("Needs follow-up (N)" / "Ready to finalize" / "Finalized"), and an empty state. Order comes from the API.
  - a create form with a title and a text area, plus a `.txt` file picker that fills the text area
  - a "Generate mock visit" button; on 503 `openai_key_required` it shows "Set OPENAI_API_KEY to generate mock visits"
- **Review** screen:
  - left: the editable text with a "Save" button (the server analyses only what changed)
  - right: fields in option-list order showing the picked option as a chip or "Not found", the quote in small italic, and a provider badge (the stub shows "Offline matcher, set OPENAI_API_KEY")
  - a follow-ups panel: each question shows its options as hints and a text answer box; submitting calls the follow-ups route
  - for each field, where its value came from (`from` and `at`, e.g. "from follow-up, 18 Dec"), plus a small "Last run" line from `survey.lastRun`, e.g. "Analysed only new text: 84 chars" / "Cached result, no new analysis" / "Re-analysed 2 changed fields"
  - when `survey.staleFields` is not empty, a banner "Option list changed: N fields need analysis" with a "Refresh" button that calls the refresh route
  - a "Correct" action on every field that opens the same answer box for that field, for when the right data arrives later
  - an answer history (`answers`, newest first, with dates) so whoever reopens the visit later sees what was added
  - a header with the status badge, "x/y match" for synthetic visits, and a "Download JSON" link
  - a "Finalize" button that is enabled only when `status === 'ready'`. Once finalized, the editors are hidden, "Finalized on <date>" is shown, and a "Reopen" button appears for later corrections.
- **Option list** screen: a JSON textarea loaded from `GET /api/options`, Save, server validation errors shown inline, and "Saved: N fields" on success.
- Loading and error states on every screen, with buttons disabled while a request is in flight (extraction can take a few seconds). Mobile-friendly layout with a small `web/src/index.css`.
- The UI never decides status, follow-ups or scores. It renders `status`, `followUps`, `answers` and `score` from the API.

VERIFY: `pnpm --filter web build`. Once 05-api is merged, run `pnpm dev`, open http://localhost:5173, open a sample visit, answer the follow-ups until the status is "Ready to finalize", finalize, then reopen, correct a field and finalize again.
COMMIT: `git add web/src web/index.html && git commit -m "Build React screens for visits, review with follow-ups and finalize, and option list"`

After COMMIT, do not push. The last line of the agent reply is: Ready to push
