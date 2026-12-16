# Execute: 06-docker

Paste this entire file as the first message of a new Agent session (Option A),
or run it from Plan Build (Option B). Either way, this file is the step.

PLAN: [docs/plan.md](../plan.md)
Read first: goal, decisions (the runtime line), wave graph, this step's paragraph.
Do not read other prompt files. Do not restate repo rules or skills.

STEP: 06-docker
WAVE: C, parallel with 05-api
DEPENDS ON: 01-workspace and 04-web done

NEEDED:
- Already in the repo: the pnpm workspace (`pnpm-workspace.yaml`, `pnpm-lock.yaml`, root `package.json` with `packageManager: pnpm@12.10.0`), `server/` (Express, pure JS, no native deps, reads `PORT`, `DATA_DIR`, `OPENAI_API_KEY`, `OPENAI_MODEL`), `web/` (Vite build into `web/dist`).
- Read after the plan: the root and package `package.json` files, `pnpm-workspace.yaml`, `web/vite.config.ts`, and the security headers in `server/server.js`.
- Env / secrets: the optional `.env` is passed via `env_file`. Never bake the key into an image. Docker Desktop WSL integration must be on (`docker --version` currently fails in this WSL shell).
- Out of scope unless listed: app code.

OWNS: `server/Dockerfile`, `web/Dockerfile`, `web/nginx.conf`, `docker-compose.yml`, `.dockerignore`
MUST NOT TOUCH: `server/*.js`, `web/src/**`, any `package.json`, the lockfile.

DELIVERABLES:
- Both images use the repo root as the build context, `node:24-slim`, and pnpm via `corepack enable`.
- `server/Dockerfile`: `pnpm install --frozen-lockfile --prod --filter server`, copy `server/`, set `ENV DATA_DIR=/data PORT=3000`, `EXPOSE 3000`, and run as non-root `node` with `/data` owned by `node`. `CMD ["node", "server.js"]` from `/app/server`.
- `web/Dockerfile`: a multi-stage build with `pnpm install --frozen-lockfile --filter web` and `pnpm --filter web build`, then copy `web/dist` and `web/nginx.conf` into `nginx:alpine`.
- `web/nginx.conf`:
  - SPA fallback via `try_files $uri /index.html`
  - `location /api/` and `location = /health` proxy to `http://api:3000`
  - `proxy_read_timeout 120s` (LLM calls) and `client_max_body_size 1m`
  - `X-Content-Type-Options`, `Referrer-Policy` and a CSP of `default-src 'self'`
- `docker-compose.yml`:
  - service `api`
    - volume `data:/data`
    - `env_file: [{ path: .env, required: false }]`
    - healthcheck `node -e "fetch('http://localhost:3000/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"`
  - service `web` with `ports: ["8080:80"]` and `depends_on: { api: { condition: service_healthy } }`
  - named volume `data`
- `.dockerignore`: `**/node_modules`, `**/data`, `.env`, `.git`, `web/dist`, `docs`, `.cursor`, `.claude`.

VERIFY: `docker compose up --build -d && sleep 5 && curl -fsS localhost:8080/health && curl -fsS localhost:8080/api/visits && curl -fsS localhost:8080/ | grep -q 'id="root"' && docker compose down`. If 05-api is not merged yet, `/api/visits` returns 404 JSON; that is fine for this step.
COMMIT: `git add server/Dockerfile web/Dockerfile web/nginx.conf docker-compose.yml .dockerignore && git commit -m "Add Docker images and compose for api and web"`

After COMMIT, do not push. The last line of the agent reply is: Ready to push
