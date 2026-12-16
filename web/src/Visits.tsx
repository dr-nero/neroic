import { useEffect, useState } from 'react'
import { api, type Lang, type VisitSummary } from './api'
import { copy } from './copy'
import { useAction } from './useAction'

export default function Visits({ lang }: { lang: Lang }) {
  const t = copy[lang]
  const [rows, setRows] = useState<VisitSummary[] | null>(null)
  const [title, setTitle] = useState('')
  const [text, setText] = useState('')
  const { busy, error, run } = useAction(lang)

  useEffect(() => {
    api.listVisits().then(setRows).catch(() => setRows([]))
  }, [])

  const open = (id: string) => { window.location.hash = `/visits/${id}` }

  const create = async () => {
    const view = await run(() => api.createVisit(title, text, lang))
    if (view) open(view.id)
  }
  const mock = async () => {
    const view = await run(() => api.mockVisit(lang))
    if (view) open(view.id)
  }
  const loadFile = async (file?: File) => {
    if (!file) return
    setText(await file.text())
    if (!title) setTitle(file.name.replace(/\.txt$/i, ''))
  }

  return (
    <div className="grid">
      <section>
        <h2>{t.visits}</h2>
        {rows === null ? <p>{t.loading}</p> : rows.length === 0 ? <p className="muted">{t.noVisits}</p> : (
          <ul className="list">
            {rows.map(row => (
              <li key={row.id}>
                <button className="row" onClick={() => open(row.id)}>
                  <strong>{row.title}</strong>
                  <span>
                    {row.synthetic && <span className="badge syn">{t.synthetic}</span>}
                    <span className={`badge ${row.status}`}>
                      {t[row.status]}{row.status === 'needs_followup' ? ` (${row.openFollowUps})` : ''}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section>
        <h2>{t.newVisit}</h2>
        <label>{t.visitTitle}<input value={title} onChange={e => setTitle(e.target.value)} maxLength={120} /></label>
        <label>{t.visitText}<textarea rows={10} value={text} onChange={e => setText(e.target.value)} /></label>
        <label className="file">{t.pickFile}<input type="file" accept=".txt,text/plain" onChange={e => loadFile(e.target.files?.[0])} /></label>
        <div className="actions">
          <button className="primary" disabled={busy || !title.trim() || !text.trim()} onClick={create}>{busy ? t.saving : t.create}</button>
          <button disabled={busy} onClick={mock}>{t.mock}</button>
        </div>
        <p className="hint">{t.mockNeedsKey}</p>
        {error && <p className="error" role="alert">{error}</p>}
      </section>
    </div>
  )
}
