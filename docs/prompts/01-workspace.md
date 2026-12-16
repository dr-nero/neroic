# Execute: 01-workspace

Paste this entire file as the first message of a new Agent session (Option A),
or run it from Plan Build (Option B). Either way, this file is the step.

PLAN: [docs/plan.md](../plan.md)
Read first: goal, decisions, wave graph, this step's paragraph.
Do not read other prompt files. Do not restate repo rules or skills.

STEP: 01-workspace
WAVE: A, runs alone
DEPENDS ON: nothing

NEEDED:
- Already in the repo: npm project at root (`package.json`, `package-lock.json`, `server.js`, `survey.js`, `providers.js`, `quality.js`, `samples.js`, `art.js`, `evaluate.js`, `server.test.js`, `samples/home-{1,2,3}/`, `public/`).
- Read after the plan: root `package.json`, `.gitignore`, and the top of `server.js` (security headers, error handler, storage helpers, which later steps reuse).
- Env / secrets: none. Local toolchain: Node 24, pnpm 12.10.0.
- Out of scope unless listed: new features.

OWNS: root `package.json`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `.gitignore`, `server/**`, `web/package.json`, `web/vite.config.ts`, `web/tsconfig*.json`, `web/eslint.config.js` (if scaffolded), `web/src/main.tsx`, `web/src/App.tsx` (placeholder), `web/index.html`; delete `package-lock.json`.
MUST NOT TOUCH: `README.md`, `.env.example`, `docs/**` (except the first commit below).

DELIVERABLES:
- First, commit the plan on its own: `git add docs && git commit -m "Add implementation plan and step prompts"`.
- `git mv` the following into `server/`:
  - `server.js`
  - `survey.js`: keep it for the field ids and EN/DE labels, which step 02 reads
  - `samples/`
- `git rm` the following:
  - `quality.js`, `art.js`, `evaluate.js`, `samples.js`, `providers.js`, `server.test.js`, `public/`
  - `samples/*/photo-*.jpg` and `samples/*/sample.json`
- Reduce `server/server.js` to the Express app with the security headers, `express.json`, `GET /health`, the JSON 404 and the error handler. Export `app` and listen on `PORT` (default 3000) when run directly. Leave a `// routes: step 05-api` marker where routes go.
- `server/package.json`: name `server`, `"type": "module"`.
  - dependencies: `express`, `openai` (latest)
  - scripts: `start` (`node --env-file-if-exists=../.env server.js`), `dev` (the same with `--watch`), `test` (`node --test`)
- Scaffold `web/` with `pnpm create vite web --template react-ts`. Placeholder `App.tsx` renders "Site Survey Extractor". `vite.config.ts` proxies `/api` and `/health` to `http://localhost:3000`.
- `pnpm-workspace.yaml` with packages `server` and `web`. Allow the `esbuild` build script using the setting this pnpm version supports.
- Root `package.json`:
  - `private: true`, `"packageManager": "pnpm@12.10.0"`
  - scripts: `dev` (`pnpm -r --parallel dev`), `test` (`pnpm -r test`), `build` (`pnpm --filter web build`)
- Delete `package-lock.json` and run `pnpm install`. `.gitignore` keeps `node_modules/`, `data/` and `.env`, and adds `web/dist/`.

VERIFY: `pnpm install && pnpm build && (pnpm --filter server start & sleep 2; curl -fsS localhost:3000/health; kill %1)`
COMMIT: `git add -A . ':!docs' ':!.cursor' && git commit -m "Restructure into pnpm workspace with Express server and Vite React web"`

After COMMIT, do not push. The last line of the agent reply is: Ready to push
