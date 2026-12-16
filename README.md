# Reonic Site Visit Copilot

A bilingual installer tool for collecting evidence, reviewing a structured survey, and packaging it for Reonic. No planner dashboard.

## Run on the VM

Install Node.js 22+ and FFmpeg. FFmpeg validates uploaded audio and prepares it for transcription.

```sh
npm ci
npm start
```

For optional speech-to-text, set `GRADIUM_API_KEY` in the server environment before running `npm start`, or copy `.env.example` to the gitignored `.env` and configure it there. Without a key, users can save audio and enter notes manually. Never commit the key.

Open http://localhost:3000. The app opens on the first of three seeded fictional sample homes with test photos and transcripts; a separate illustration-only demo is also available. Microphone access requires localhost or HTTPS. The service listens on the VM network; without a separate authentication layer, **use only synthetic or approved anonymized data**. Visits and media persist in `data/`; set `DATA_DIR` for a different data volume. Run `npm test` for offline checks.

## Walkthrough

1. Open the seeded demo or create a visit by address. Add a short memo or notes. Camera/upload slots flag obvious photo quality issues before upload, and the server checks again.
2. Optionally upload a floor plan image and pin rooms. The app starts at the entrance, prefers staying on the same floor, and follows nearby pins. This is a suggested capture order, not navigation around doors or walls.
3. If a roof photo is unavailable, use the illustrative satellite mockup. It is not imagery of the property and never counts as verified evidence.
4. Review the proposed mapping in **Reonic view**. Download JSON or a ZIP containing the survey and referenced media.

The default `LLM_PROVIDER=stub` extracts a limited field set from English/German notes and installer observations linked to photos. It does not visually interpret image content. The confidence scores are placeholder heuristic scores, not measured probabilities. When transcription is unavailable, the memo is retained and the app asks for manual notes rather than fabricating evidence.

## Evaluation

Run `npm run eval` to compare the extractable subset with the supplied synthetic reference surveys. This is seven field labels across three homes, not whole-survey or unseen-home accuracy. Photo scores compare the technical quality check with the fixture labels; they do not measure image understanding or automated slot assignment (fixture slots are supplied). Samples contain text transcripts, not original audio recordings.

## Reonic integration

Prefer a Reonic-supported project API or importer: resolve the target project, upload attachments to obtain media IDs, map and validate survey fields, stage a draft, then have the installer confirm before submitting. The JSON's segment numbers follow the supplied form; field IDs are provisional. The ZIP is a demo interchange package, **not a verified Reonic import format**. To connect, obtain the official field identifiers/requiredness, project IDs, attachment upload and import contract, authorization, and a sandbox or test project. Don't automate form entry against the live UI without Reonic's approval.
