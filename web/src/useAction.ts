import { useState } from 'react'
import { ApiError, type Lang } from './api'
import { copy } from './copy'

export function useAction(lang: Lang) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function run<T>(fn: () => Promise<T>): Promise<T | undefined> {
    setBusy(true)
    setError(null)
    try {
      return await fn()
    } catch (e) {
      const code = e instanceof ApiError ? e.code : ''
      setError(copy[lang].errors[code] ?? copy[lang].unknownError)
      return undefined
    } finally {
      setBusy(false)
    }
  }
  return { busy, error, run }
}
