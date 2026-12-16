import type { Lang } from './api'

const en = {
  title: 'Site Survey Extractor', visits: 'Visits', options: 'Option list', loading: 'Loading...', back: 'Back',
  noVisits: 'No visits yet. Create one from text, or generate a mock visit.',
  newVisit: 'New visit', visitTitle: 'Title (e.g. address)', visitText: 'Visit text or notes', pickFile: 'Load .txt file',
  create: 'Create and extract', mock: 'Generate mock visit', mockNeedsKey: 'Set OPENAI_API_KEY to generate mock visits',
  synthetic: 'Synthetic', needs_followup: 'Needs follow-up', ready: 'Ready to finalize', finalized: 'Finalized',
  save: 'Save', saving: 'Working...', notFound: 'Not found', correct: 'Correct', answerPlaceholder: 'Answer or correction',
  submit: 'Submit', followUps: 'Follow-up questions', required: 'required', noFollowUps: 'Nothing left to ask.',
  history: 'Answer history', finalize: 'Finalize', reopen: 'Reopen', finalizedOn: 'Finalized on', download: 'Download JSON',
  match: 'match', fields: 'Fields', text: 'Text', offline: 'Offline matcher, set OPENAI_API_KEY',
  lastRun: 'Last run', staleBanner: (n: number) => `Option list changed: ${n} field(s) need analysis`, refresh: 'Refresh',
  from: { text: 'from text', followup: 'from follow-up', correction: 'from correction' },
  run: {
    full: (c: number) => `Analysed the whole text (${c} chars)`,
    delta: (c: number) => `Analysed only new text: ${c} chars`,
    fields: (n: number) => `Re-analysed ${n} changed field(s)`,
    cache_hit: () => 'Cached result, no new analysis',
  },
  optionsHelp: 'Each field needs id, label {en, de}, required and options. Validated on save.',
  saved: (n: number) => `Saved: ${n} fields`, errors: {
    openai_key_required: 'Set OPENAI_API_KEY to use this.', not_ready: 'Required follow-ups are still open.',
    visit_finalized: 'This visit is finalized. Reopen it first.', extraction_failed: 'Extraction failed. Try again.',
    invalid_option_list: 'Invalid option list.', title_required: 'A title is required.', text_required: 'Text is required.',
    answer_required: 'An answer is required.', text_too_long: 'Text is too long (max 20000 chars).',
  } as Record<string, string>, unknownError: 'Something went wrong.', retry: 'Retry',
}

const de: typeof en = {
  title: 'Objekterfassung', visits: 'Besuche', options: 'Optionsliste', loading: 'Lädt...', back: 'Zurück',
  noVisits: 'Noch keine Besuche. Erstelle einen aus Text oder generiere einen Mock-Besuch.',
  newVisit: 'Neuer Besuch', visitTitle: 'Titel (z. B. Adresse)', visitText: 'Besuchstext oder Notizen', pickFile: '.txt-Datei laden',
  create: 'Erstellen und extrahieren', mock: 'Mock-Besuch generieren', mockNeedsKey: 'OPENAI_API_KEY setzen, um Mock-Besuche zu generieren',
  synthetic: 'Synthetisch', needs_followup: 'Rückfragen offen', ready: 'Bereit zum Abschließen', finalized: 'Abgeschlossen',
  save: 'Speichern', saving: 'Arbeitet...', notFound: 'Nicht gefunden', correct: 'Korrigieren', answerPlaceholder: 'Antwort oder Korrektur',
  submit: 'Senden', followUps: 'Rückfragen', required: 'Pflicht', noFollowUps: 'Keine Rückfragen mehr.',
  history: 'Antwortverlauf', finalize: 'Abschließen', reopen: 'Wieder öffnen', finalizedOn: 'Abgeschlossen am', download: 'JSON herunterladen',
  match: 'Treffer', fields: 'Felder', text: 'Text', offline: 'Offline-Abgleich, OPENAI_API_KEY setzen',
  lastRun: 'Letzter Lauf', staleBanner: (n: number) => `Optionsliste geändert: ${n} Feld(er) müssen analysiert werden`, refresh: 'Aktualisieren',
  from: { text: 'aus Text', followup: 'aus Rückfrage', correction: 'aus Korrektur' },
  run: {
    full: (c: number) => `Gesamten Text analysiert (${c} Zeichen)`,
    delta: (c: number) => `Nur neuen Text analysiert: ${c} Zeichen`,
    fields: (n: number) => `${n} geänderte(s) Feld(er) neu analysiert`,
    cache_hit: () => 'Zwischengespeichertes Ergebnis, keine neue Analyse',
  },
  optionsHelp: 'Jedes Feld braucht id, label {en, de}, required und options. Wird beim Speichern geprüft.',
  saved: (n: number) => `Gespeichert: ${n} Felder`, errors: {
    openai_key_required: 'Dafür OPENAI_API_KEY setzen.', not_ready: 'Pflicht-Rückfragen sind noch offen.',
    visit_finalized: 'Besuch ist abgeschlossen. Zuerst wieder öffnen.', extraction_failed: 'Extraktion fehlgeschlagen. Erneut versuchen.',
    invalid_option_list: 'Ungültige Optionsliste.', title_required: 'Titel erforderlich.', text_required: 'Text erforderlich.',
    answer_required: 'Antwort erforderlich.', text_too_long: 'Text zu lang (max. 20000 Zeichen).',
  }, unknownError: 'Etwas ist schiefgelaufen.', retry: 'Erneut versuchen',
}

export const copy: Record<Lang, typeof en> = { en, de }

export function initialLang(): Lang {
  const stored = localStorage.getItem('lang')
  return stored === 'de' ? 'de' : 'en'
}
