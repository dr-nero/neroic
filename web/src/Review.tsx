import { useCallback, useEffect, useState } from 'react'
import { api, type Field, type Lang, type OptionList, type VisitView } from './api'
import { copy } from './copy'
import { useAction } from './useAction'

const fmt = (iso: string) => new Date(iso).toLocaleDateString()

function AnswerBox({ lang, field, hint, busy, onSubmit }: {
  lang: Lang; field: string; hint: string[]; busy: boolean; onSubmit: (fieldId: string, answer: string) => Promise<void>
}) {
  const t = copy[lang]
  const [value, setValue] = useState('')
  return (
    <form className="answer" onSubmit={async e => { e.preventDefault(); await onSubmit(field, value); setValue('') }}>
      <input list={`o-${field}`} value={value} placeholder={t.answerPlaceholder} onChange={e => setValue(e.target.value)} />
      <datalist id={`o-${field}`}>{hint.map(o => <option key={o} value={o} />)}</datalist>
      <button disabled={busy || !value.trim()}>{t.submit}</button>
    </form>
  )
}

export default function Review({ id, lang }: { id: string; lang: Lang }) {
  const t = copy[lang]
  const [view, setView] = useState<VisitView | null>(null)
  const [list, setList] = useState<OptionList | null>(null)
  const [text, setText] = useState('')
  const [fixing, setFixing] = useState<string | null>(null)
  const [loadError, setLoadError] = useState(false)
  const { busy, error, run } = useAction(lang)

  const load = useCallback(() => {
    setLoadError(false)
    Promise.all([api.getVisit(id), api.getOptions()])
      .then(([v, l]) => { setView(v); setText(v.text); setList(l) })
      .catch(() => setLoadError(true))
  }, [id])
  useEffect(load, [load])

  const apply = async (fn: () => Promise<VisitView>) => {
    const next = await run(fn)
    if (next) { setView(next); setText(next.text); setFixing(null) }
  }

  if (loadError) return <p className="error">{t.unknownError} <button onClick={load}>{t.retry}</button></p>
  if (!view || !list) return <p>{t.loading}</p>

  const locked = view.status === 'finalized'
  const { survey } = view
  const title = (f: Field) => f.label[lang]
  const run1 = survey.lastRun

  return (
    <div>
      <p><a href="#/">&larr; {t.back}</a></p>
      <div className="head">
        <h2>{view.title}</h2>
        <div className="badges">
          {view.synthetic && <span className="badge syn">{t.synthetic}</span>}
          <span className={`badge ${view.status}`}>
            {t[view.status]}{view.status === 'needs_followup' ? ` (${view.followUps.filter(f => f.required).length})` : ''}
          </span>
          {view.score && <span className="badge">{view.score.correct}/{view.score.total} {t.match}</span>}
          <span className="badge">{survey.provider === 'stub' ? t.offline : survey.model}</span>
        </div>
        <div className="actions">
          <a className="button" href={api.exportUrl(id)}>{t.download}</a>
          {locked
            ? <button disabled={busy} onClick={() => apply(() => api.reopen(id))}>{t.reopen}</button>
            : <button className="primary" disabled={busy || view.status !== 'ready'} onClick={() => apply(() => api.finalize(id))}>{t.finalize}</button>}
        </div>
        {locked && view.finalizedAt && <p className="ok">{t.finalizedOn} {fmt(view.finalizedAt)}</p>}
        {error && <p className="error" role="alert">{error}</p>}
      </div>

      {survey.staleFields.length > 0 && !locked && (
        <div className="banner">
          {t.staleBanner(survey.staleFields.length)}
          <button disabled={busy} onClick={() => apply(() => api.refresh(id))}>{t.refresh}</button>
        </div>
      )}

      <div className="grid">
        <section>
          <h3>{t.text}</h3>
          <textarea rows={18} value={text} disabled={locked} onChange={e => setText(e.target.value)} />
          {!locked && <div className="actions"><button disabled={busy || text === view.text || !text.trim()} onClick={() => apply(() => api.saveText(id, text))}>{busy ? t.saving : t.save}</button></div>}
          {run1 && <p className="hint">{t.lastRun}: {run1.mode === 'cache_hit' ? t.run.cache_hit() : run1.mode === 'fields' ? t.run.fields(run1.fields) : t.run[run1.mode](run1.chars)}</p>}
        </section>

        <section>
          <h3>{t.fields}</h3>
          <ul className="fields">
            {list.fields.map(field => {
              const item = survey.items[field.id]
              return (
                <li key={field.id}>
                  <div className="fieldhead">
                    <strong>{title(field)}{field.required && <span className="req"> *</span>}</strong>
                    {item?.value ? <span className="chip">{item.value}</span> : <span className="chip none">{t.notFound}</span>}
                  </div>
                  {item?.quote && <em className="quote">&ldquo;{item.quote}&rdquo;</em>}
                  {item?.value && item.from && <small className="muted"> {t.from[item.from]}{item.at ? `, ${fmt(item.at)}` : ''}</small>}
                  {!locked && (fixing === field.id
                    ? <AnswerBox lang={lang} field={field.id} hint={field.options} busy={busy} onSubmit={(f, a) => apply(() => api.answer(id, f, a))} />
                    : <button className="link" onClick={() => setFixing(field.id)}>{t.correct}</button>)}
                </li>
              )
            })}
          </ul>

          <h3>{t.followUps}</h3>
          {view.followUps.length === 0 ? <p className="muted">{t.noFollowUps}</p> : (
            <ul className="fields">
              {view.followUps.map(row => (
                <li key={row.fieldId}>
                  <strong>{row.question[lang]}</strong> {row.required && <span className="req">({t.required})</span>}
                  <div className="muted">{row.options.join(' / ')}</div>
                  {!locked && <AnswerBox lang={lang} field={row.fieldId} hint={row.options} busy={busy} onSubmit={(f, a) => apply(() => api.answer(id, f, a))} />}
                </li>
              ))}
            </ul>
          )}

          {view.answers.length > 0 && (
            <>
              <h3>{t.history}</h3>
              <ul className="history">
                {[...view.answers].reverse().map((a, i) => (
                  <li key={i}><span className="muted">{fmt(a.at)}</span> {list.fields.find(f => f.id === a.fieldId)?.label[lang] ?? a.fieldId}: {a.answer}</li>
                ))}
              </ul>
            </>
          )}
        </section>
      </div>
    </div>
  )
}
