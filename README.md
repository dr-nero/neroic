# Site Survey Extractor

Paste or upload visit text (an installer/homeowner conversation or notes). An editable **option list** defines each survey field and its allowed answers. OpenAI picks exactly one option per field (or none) and quotes its evidence. Fields with no answer become follow-up questions; answering them later fills or corrects fields, and a visit can then be finalized. OpenAI can also generate synthetic mock visits for demos.

## Run with Docker

```sh
cp .env.example .env     # then set OPENAI_API_KEY
docker compose up --build
```

Open http://localhost:8080. Data persists in the `data` volume.

## Develop

Node 24+ and pnpm 12 (`corepack enable`).

```sh
pnpm install
pnpm dev     # UI http://localhost:5173, API http://localhost:3000
pnpm test
pnpm build
```

Layout: `server/` (Express API) and `web/` (Vite + React + TypeScript).

## Option list

Edit it on the **Option list** screen (saved server-side and validated). Every field is a choice:

```json
{ "fields": [{ "id": "heating_type", "label": { "en": "Existing heating", "de": "Bestehende Heizung" },
  "required": true, "options": ["Gas boiler", "Oil boiler", "Heat pump"] }] }
```

Changing the list marks the affected fields stale on each visit; **Refresh** analyses only those fields.

## Visit lifecycle and incremental analysis

- Status: needs follow-up, then ready, then finalized. Finalize needs no open required follow-ups. A finalized visit is read-only until reopened, so correct data arriving later can still be added. Every answer is kept with its date in the history and in the export.
- Old picks are kept. Only new data is sent to OpenAI: a follow-up or correction sends just the answer; appended text sends just the addition (any other edit re-analyses the whole text); an option-list change sends only the changed fields. A new value overrides an old one, while "not found" never erases one. Results are cached by hash in `DATA_DIR/cache` (safe to delete). The review screen shows what each run analysed.

## Without an API key

The app still runs: an offline matcher looks for option text verbatim in the notes, which is far weaker than the model. Mock generation is disabled and returns a clear message.

## Honesty notes

- Mock visits are synthetic and labelled so. The "x/y match" score only measures synthetic visits against the answers they were generated from.
- Extraction can be wrong. Review before exporting. The service has no authentication, so use only synthetic or approved anonymized data.

## Not in this version

Photos, floor plans, audio transcription and authentication. They are still in git history (commit `3b8bd91`).

## Reonic integration

The exported JSON (`schemaVersion` 2.0) is a demo interchange format, not a verified Reonic import. A real integration needs Reonic's official field identifiers, project IDs, an import contract, authorization and a sandbox project.
