# Reonic Site Visit Copilot

A phone app for heat-pump installers. The installer talks and takes photos during the site visit; the copilot fills Reonic's survey form, shows the evidence behind every answer, and flags what is missing or contradictory. English and German.

![Photo step, voice-guided camera, conflict view (German) and Reonic export](docs/screens.png)

Demo video (3 min): [docs/reonic-copilot-demo.mp4](docs/reonic-copilot-demo.mp4)

## How it works

```mermaid
flowchart LR
  subgraph Phone
    mic[Microphone] --> live[Live transcript]
    cam[Camera] --> q{Photo quality OK?}
    q -- no --> retake[Retake now]
    plan[Floor plan, optional] --> route[Walkthrough route]
  end
  live -- "PCM audio, WebSocket" --> stt[Gradium speech-to-text]
  q -- yes --> vision[Claude reads the photo]
  stt --> memo[Memo claims with quote]
  vision --> photo[Photo claims]
  memo --> rules{Plain code compares}
  photo --> rules
  rules -- agree --> field[Field filled, evidence attached]
  rules -- disagree --> alarm[Alarm: installer decides]
  alarm --> field
  field --> export[Reonic export: JSON or ZIP]
```

The rule throughout: **the LLM extracts, plain code decides, the installer always wins.**

| Step | What happens |
|---|---|
| **Listen** | Speech is streamed to Gradium and appears as text within 1 to 2 seconds. Each finished sentence is saved and checked while the recording continues. |
| **Guide** | "Next, a picture of the electric meter" jumps to that step and opens the camera. A plain statement ("the roof is slate") jumps to the step without opening the camera. Guidance can be paused. |
| **Check photos** | The phone and the server check size, darkness, overexposure and blur. Claude then reads the photo and flags it if it does not show what the slot needs. |
| **Compare** | Every claim keeps its source: a quoted sentence (with its audio snippet) or a photo. If memo and photo disagree, the field stays empty, both claims are shown, and the status bar raises an alarm. |
| **Decide** | The copilot suggests the photo for things you can see and the memo for household facts. The installer confirms, picks the other, or types a value. |
| **Route** | With a floor plan and pinned rooms, the checklist follows a route that starts outside and prefers nearby rooms on the same floor. |
| **Export** | Fields and photos are grouped by Reonic's form segments (1.1, 2.1 to 2.8), with evidence, decisions and open items. |

A second browser opened with `?watch` follows the phone live, for presenting.

## Tech

- **Server:** Node.js 22, Express 5, one process. Visits and media are files in `data/`; no database.
- **Frontend:** plain JavaScript, HTML and CSS in `public/`; no build step.
- **Speech:** Gradium streaming speech-to-text over WebSocket (24 kHz mono PCM).
- **Vision and extraction:** Anthropic Claude, or any OpenAI-compatible API. `LLM_PROVIDER=stub` runs without a key using text patterns and does not read images.
- **Images:** `sharp` for resizing and quality metrics.

## Run

Needs Node.js 22+ and FFmpeg.

```sh
npm ci
cp .env.example .env   # set LLM_PROVIDER=llm, ANTHROPIC_API_KEY, GRADIUM_API_KEY
npm start              # http://localhost:3000
npm test               # offline, no keys needed
npm run eval           # compare with the sample homes' reference surveys
```

The microphone and camera need localhost or HTTPS. There is no login: use only synthetic or anonymized data.

## Sample data and accuracy

Three fictional sample homes with photos, transcripts and reference surveys, plus a "twist" home where the homeowner's memo contradicts the photos. With Claude, 6 of 7 reference fields match across the three homes. That is 7 labels on 3 homes, not a measure of accuracy on unseen homes.

## Limits

- **No direct Reonic import.** The export follows the form's segments, but field IDs are provisional. A real import needs Reonic's API contract and a test project.
- **Satellite roof fallback is a labelled mock image**, not imagery of the property, and never counts as evidence.
- **Sample floor plans are mock-ups.**
- Voice guidance matches keywords in English and German, not meaning.
