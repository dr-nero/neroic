import { useEffect, useState } from 'react'
import type { Lang } from './api'
import { copy, initialLang } from './copy'
import Options from './Options'
import Review from './Review'
import Visits from './Visits'

const readHash = () => window.location.hash.replace(/^#/, '') || '/'

export default function App() {
  const [route, setRoute] = useState(readHash)
  const [lang, setLang] = useState<Lang>(initialLang)
  const t = copy[lang]

  useEffect(() => {
    const onHash = () => setRoute(readHash())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  const pickLang = (next: Lang) => { localStorage.setItem('lang', next); setLang(next) }
  const visitId = route.startsWith('/visits/') ? route.slice('/visits/'.length) : null

  return (
    <div className="shell">
      <header className="bar">
        <a className="brand" href="#/">{t.title}</a>
        <nav>
          <a href="#/" aria-current={route === '/' ? 'page' : undefined}>{t.visits}</a>
          <a href="#/options" aria-current={route === '/options' ? 'page' : undefined}>{t.options}</a>
        </nav>
        <div className="lang">
          {(['en', 'de'] as const).map(l => (
            <button key={l} className={l === lang ? 'on' : ''} onClick={() => pickLang(l)}>{l.toUpperCase()}</button>
          ))}
        </div>
      </header>
      <main>
        {visitId ? <Review id={visitId} lang={lang} /> : route === '/options' ? <Options lang={lang} /> : <Visits lang={lang} />}
      </main>
    </div>
  )
}
