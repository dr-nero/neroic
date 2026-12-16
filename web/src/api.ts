export type Lang = 'en' | 'de'
export type Field = { id: string; label: Record<Lang, string>; required: boolean; options: string[] }
export type OptionList = { fields: Field[] }
export type Item = { value: string | null; quote: string | null; from?: 'text' | 'followup' | 'correction'; at?: string }
export type Status = 'needs_followup' | 'ready' | 'finalized'
export type VisitSummary = {
  id: string; title: string; lang: Lang; synthetic: boolean; createdAt: string; status: Status; openFollowUps: number
}
export type LastRun = { mode: 'full' | 'delta' | 'fields' | 'cache_hit'; chars: number; fields: number }
export type VisitView = {
  id: string; title: string; lang: Lang; synthetic: boolean; createdAt: string; text: string
  survey: {
    provider: 'openai' | 'stub' | null; model: string | null; extractedAt: string | null
    items: Record<string, Item>; lastRun: LastRun | null; staleFields: string[]
  }
  followUps: { fieldId: string; required: boolean; question: Record<Lang, string>; options: string[] }[]
  answers: { fieldId: string; answer: string; at: string }[]
  status: Status; finalizedAt: string | null; score: { correct: number; total: number } | null
}

export class ApiError extends Error {
  code: string
  constructor(code: string) { super(code); this.code = code }
}

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const data = await res.json().catch(() => null)
  if (!res.ok) throw new ApiError(data?.error ?? 'server_error')
  return data as T
}

const v = (id: string) => `/api/visits/${id}`

export const api = {
  listVisits: () => request<VisitSummary[]>('GET', '/api/visits'),
  createVisit: (title: string, text: string, lang: Lang) => request<VisitView>('POST', '/api/visits', { title, text, lang }),
  mockVisit: (lang: Lang) => request<VisitView>('POST', '/api/visits/mock', { lang }),
  getVisit: (id: string) => request<VisitView>('GET', v(id)),
  saveText: (id: string, text: string) => request<VisitView>('PUT', `${v(id)}/text`, { text }),
  answer: (id: string, fieldId: string, answer: string) => request<VisitView>('POST', `${v(id)}/followups`, { fieldId, answer }),
  refresh: (id: string) => request<VisitView>('POST', `${v(id)}/refresh`),
  finalize: (id: string) => request<VisitView>('POST', `${v(id)}/finalize`),
  reopen: (id: string) => request<VisitView>('POST', `${v(id)}/reopen`),
  exportUrl: (id: string) => `${v(id)}/export`,
  getOptions: () => request<OptionList>('GET', '/api/options'),
  saveOptions: (list: unknown) => request<OptionList>('PUT', '/api/options', list),
}
