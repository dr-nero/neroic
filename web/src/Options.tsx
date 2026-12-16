import { useEffect, useState } from 'react'
import { api, ApiError, type Lang, type OptionList } from './api'
import { copy } from './copy'
import { useAction } from './useAction'

export default function Options({ lang }: { lang: Lang }) {
  const t = copy[lang]
  const [json, setJson] = useState<string | null>(null)
  const [saved, setSaved] = useState<number | null>(null)
  const { busy, error, run } = useAction(lang)

  useEffect(() => {
    api.getOptions().then(list => setJson(JSON.stringify(list, null, 2)))
  }, [])

  const save = async () => {
    let parsed: OptionList
    try { parsed = JSON.parse(json ?? '') } catch { await run(() => Promise.reject(new ApiError('invalid_option_list'))); return }
    const list = await run(() => api.saveOptions(parsed))
    if (list) { setJson(JSON.stringify(list, null, 2)); setSaved(list.fields.length) }
  }

  if (json === null) return <p>{t.loading}</p>
  return (
    <section>
      <h2>{t.options}</h2>
      <p className="hint">{t.optionsHelp}</p>
      <textarea className="code" rows={24} value={json} onChange={e => { setJson(e.target.value); setSaved(null) }} spellCheck={false} />
      <div className="actions">
        <button className="primary" disabled={busy} onClick={save}>{busy ? t.saving : t.save}</button>
      </div>
      {saved !== null && <p className="ok" role="status">{t.saved(saved)}</p>}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  )
}
