# Execute: 07-readme

Paste this entire file as the first message of a new Agent session (Option A),
or run it from Plan Build (Option B). Either way, this file is the step.

PLAN: [docs/plan.md](../plan.md)
Read first: goal, decisions (including the no-key behavior and the parked items), wave graph, this step's paragraph.
Do not read other prompt files. Do not restate repo rules or skills.

STEP: 07-readme
WAVE: D, runs alone
DEPENDS ON: 01 through 06 done

NEEDED:
- Already in the repo: the full app, `docker-compose.yml`, and the root scripts.
- Read after the plan: current `README.md` (keep the spirit of its honesty notes and the Reonic integration section), `.env.example`, root `package.json`, `docker-compose.yml`.
- Env / secrets: none needed to write. The smoke test runs without a key.
- Out of scope unless listed: code and config.

OWNS: `README.md`, `.env.example`
MUST NOT TOUCH: everything else.

DELIVERABLES:
- README:
  - one-paragraph description: text plus option list in, OpenAI picks one option per field, follow-ups for gaps, synthetic mock visits
  - "Run with Docker": `cp .env.example .env`, set `OPENAI_API_KEY`, `docker compose up --build`, open http://localhost:8080
  - "Develop": `corepack enable`, `pnpm install`, `pnpm dev` (UI :5173, API :3000), `pnpm test`
  - the option list format with a short example
  - incremental analysis: old picks are cached, and only new answers, appended text or changed option-list fields are sent to OpenAI. The cache lives in `DATA_DIR/cache` and can be deleted safely.
  - the visit lifecycle: needs follow-up, then ready, then finalized. Visits can be reopened when correct data arrives later, and every answer is kept in the history and the export.
  - a no-key note: the offline matcher is limited and mock generation is disabled
  - honesty notes: mock visits are synthetic and labelled; the "x/y match" score only measures synthetic visits; extraction can be wrong, so review before export
  - "Not in this version": photos, floor plan, audio, auth
  - the trimmed Reonic integration section
- `.env.example`: `OPENAI_API_KEY=` (empty), `OPENAI_MODEL=gpt-4o-mini`, `PORT=3000`, `DATA_DIR=`.
- Smoke test: `pnpm test && pnpm build && docker compose up --build -d`. Open http://localhost:8080 and Sample Home 1, then run `docker compose down`.

VERIFY: the smoke test passes, and every README command runs as written.
COMMIT: `git add README.md .env.example && git commit -m "Document OpenAI extraction, Docker and pnpm workflow"`

After COMMIT, do not push. The last line of the agent reply is: Ready to push
