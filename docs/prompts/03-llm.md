# Execute: 03-llm

Paste this entire file as the first message of a new Agent session (Option A),
or run it from Plan Build (Option B). Either way, this file is the step.

PLAN: [docs/plan.md](../plan.md)
Read first: goal, decisions (the `OptionList` and `Item` shapes, the formulas list, and the no-key behavior), wave graph, this step's paragraph.
Do not read other prompt files. Do not restate repo rules or skills.

STEP: 03-llm
WAVE: B, parallel with 02-rules and 04-web
DEPENDS ON: 01-workspace done

NEEDED:
- Already in the repo: the `openai` dependency in `server/package.json`, and `samples/home-{1,2,3}/transcript.txt`, which are long, chatty EN/DE transcripts and make good test inputs.
- Read after the plan: one sample transcript, and the `OptionList` shape in the plan. Step 02 writes `options.js` in parallel, so build test option lists inline.
- Env / secrets: `OPENAI_API_KEY` (optional; tests must not need it) and `OPENAI_MODEL` (default `gpt-4o-mini`).
- Out of scope unless listed: HTTP, persistence and the UI.

OWNS: `server/llm.js`, `server/extract.js`, `server/extract.test.js`, `server/cache.js`, `server/cache.test.js`, `server/mock.js`, `server/mock.test.js`
MUST NOT TOUCH: `server/server.js`, `server/options.js`, `server/followup.js`, `web/**`, any `package.json`, the lockfile.

DELIVERABLES:
- `server/llm.js`: `getClient(env = process.env)` returns `new OpenAI({ apiKey })`, or null when there is no key. It also exports `model(env)`.
- `server/extract.js`:
  - `buildSchema(optionList)`: a strict JSON schema. Each field id maps to `{ value: enum [...options, null], quote: string | null }`, all fields are required, and `additionalProperties` is false.
  - `extractSurvey(text, optionList, { client, model })`:
    - when there is no client, return `stubExtract`
    - otherwise call `client.chat.completions.create` with `response_format: { type: 'json_schema', json_schema: { name: 'survey', strict: true, schema } }` and temperature 0
    - the system prompt says: pick only from the listed options, use null when the text does not state it, quote the exact supporting words, and the text may be EN or DE
    - parse the reply and pass it through `normalizePicks`
    - return `{ provider: 'openai', model, extractedAt, items }`
  - `normalizePicks(raw, optionList)`: every field is present, and any value not exactly in its options becomes `{ value: null, quote: null }`.
  - `stubExtract(text, optionList)`: case-insensitive match of each option string in the text. Exactly one match is a pick with the matched snippet as the quote; zero or several matches give null. Returns `provider: 'stub'`.
- `server/cache.js`:
  - `fileStore(dir)` returns `{ get(key), set(key, value) }` backed by `dir/<key>.json` (creating `dir`); `memoryStore()` is the same API over a Map, for tests.
  - `cachedExtract(text, optionList, { client, model, store })`:
    - the key is `sha256(provider + model + JSON.stringify(buildSchema(optionList)) + text)`
    - on a hit it returns the stored result with `cacheHit: true` and no client call
    - on a miss it calls `extractSurvey` and stores the result
    - an empty text returns all-null items without calling anything
- `server/mock.js`:
  - `pickTruth(optionList, random = Math.random)`: one option per field, with about 2 random fields set to null.
  - `generateMock(optionList, { client, model, lang, random })`:
    - throws `openai_key_required` (status 503) when there is no client
    - asks for a realistic 150-300 word installer/homeowner site-visit transcript in `lang` that states every non-null truth value naturally and never mentions the null ones
    - returns `{ title: 'Synthetic visit <short id>', text, truth }`
- Tests use a fake client object whose `chat.completions.create` records its arguments and returns a canned JSON message. Cover:
  - schema enums include null
  - an out-of-list value is normalized to null
  - stub: one match, no match, and an ambiguous double match
  - mock: throws without a client; with a fake client it returns truth and text, and the prompt includes the truth values
  - cache: the second identical call does not hit the fake client; a different option list or text misses; an empty text makes no call
  - no network calls

VERIFY: `pnpm --filter server test`. Optional manual check with a key: `OPENAI_API_KEY=... node -e "..."` extracting from `samples/home-1/transcript.txt`.
COMMIT: `git add server/llm.js server/extract.js server/extract.test.js server/cache.js server/cache.test.js server/mock.js server/mock.test.js && git commit -m "Add OpenAI option-constrained extraction, result cache, offline stub and mock generator"`

After COMMIT, do not push. The last line of the agent reply is: Ready to push
