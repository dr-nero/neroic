# Execute: 02-rules

Paste this entire file as the first message of a new Agent session (Option A),
or run it from Plan Build (Option B). Either way, this file is the step.

PLAN: [docs/plan.md](../plan.md)
Read first: goal, decisions (the `OptionList`, `Item` and `VisitView` shapes, and the formulas list), wave graph, this step's paragraph.
Do not read other prompt files. Do not restate repo rules or skills.

STEP: 02-rules
WAVE: B, parallel with 03-llm and 04-web
DEPENDS ON: 01-workspace done

NEEDED:
- Already in the repo: `server/survey.js` with `fields` (ids, EN/DE titles, required flags) and `segments`.
- Read after the plan: `server/survey.js`.
- Env / secrets: none.
- Out of scope unless listed: OpenAI, HTTP and the UI.

OWNS: `server/options.js`, `server/options.test.js`, `server/followup.js`, `server/followup.test.js`, `server/incremental.js`, `server/incremental.test.js`
MUST NOT TOUCH: `server/server.js`, `server/extract.js`, `server/mock.js`, `server/llm.js`, `server/survey.js`, `web/**`, any `package.json`, the lockfile.

DELIVERABLES:
- `server/options.js`:
  - `defaultOptionList`: an `OptionList` built from the choice-like fields in `survey.js`. Skip `site_address` and `meter_id`. Labels come from survey.js and `required` copies survey.js. Use short, realistic option sets, for example:
    - building type: Detached / Semi-detached / Terraced / Multi-family
    - heating: Gas boiler / Oil boiler / Electric / Heat pump / District heating / Wood or pellet
    - main fuse: 35 A / 50 A / 63 A / 80 A / 100 A
    - bucketed ranges for roof pitch, consumption, cylinder size and household size
  - `parseOptionList(input)` returns a clean `OptionList`. It throws `Error('invalid_option_list')` with `status = 400` when:
    - `fields` is missing, empty or has more than 50 entries
    - an id is not `[a-z0-9_]+`, or ids repeat
    - labels are missing
    - `options` is empty, has more than 30 entries, or has duplicates
- `server/followup.js`:
  - `followUps(items, optionList)` returns `[{ fieldId, required, question: { en, de }, options }]` for every field whose item is missing or null, in option-list order. Questions come from templates using the field label, for example EN "What is the {label}?" and DE "Wie lautet: {label}?".
  - `isReady(followUps)` is true when no required follow-up remains.
  - `visitStatus({ finalizedAt }, followUps)` returns `'finalized'` when `finalizedAt` is set, `'ready'` when `isReady`, and `'needs_followup'` otherwise.
  - `canFinalize(status)` is true only for `'ready'`.
  - `appendAnswer(text, field, answer)`, where `field` is any option-list field (filling a gap or correcting a pick). It returns the text plus a line `\n\nFollow-up - {field.label.en}: {answer}` with the answer trimmed to 500 characters. An empty answer throws `answer_required` (status 400).
  - `scorePicks(items, truth)` returns `{ correct, total }` over the fields in `truth`; a null truth value counts as correct only when the item is null too.
- `server/incremental.js`, pure with no I/O:
  - `textDelta(oldText, newText)` returns `newText.slice(oldText.length)` trimmed when `newText` starts with `oldText` and adds something; `''` when they are equal (nothing to analyse); and null for any other edit (a full run is needed).
  - `mergePicks(oldItems, newItems, { from, at })` keeps every old item, except that each non-null new pick replaces the old one and is stamped with `from` and `at`. Null new picks never erase old picks.
  - `changedFields(oldList, newList)` returns `{ added, changed, removed }` field ids, where `changed` means the option set or the label differs.
- Tests (node:test) call the functions without HTTP. Cover happy, negative and edge cases for each function: the default list passes `parseOptionList`, duplicate ids are rejected, an all-filled item set gives zero follow-ups and is ready, and an optional-only gap is still ready. For status, cover all three values, check that `finalizedAt` wins even with open follow-ups, and check that `canFinalize` is false for `needs_followup` and `finalized`. For the incremental rules, cover: append gives the delta, an identical text gives `''`, a mid-text edit gives null, a merge with a null keeps the old pick, a merge with a value overrides and stamps `from`, and `changedFields` handles added, removed and options-changed fields.

VERIFY: `pnpm --filter server test`
COMMIT: `git add server/options.js server/options.test.js server/followup.js server/followup.test.js server/incremental.js server/incremental.test.js && git commit -m "Add option list, follow-up, visit status and incremental merge rules"`

After COMMIT, do not push. The last line of the agent reply is: Ready to push
