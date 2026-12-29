import { useState, useEffect, useRef } from 'react'
import { demos } from './demo'
import { summarizeSession } from './aggregate'
import type { Recording, IndexData } from './data'

const token = document.querySelector<HTMLMetaElement>('meta[name="tt-local"]')?.content
export const local = !!token
const samples = local ? [] : demos(Date.now())
export const headers = { 'X-Trace-Theater': token ?? '' }
const empty: IndexData = {
  sessions: samples.map(summarizeSession).sort((a, b) => b.started - a.started),
  updated: local ? 0 : Date.now(),
  version: 0,
  scanned: 0,
  total: 0,
  skipped: 0,
  scanning: local,
}

export function useFeed() {
  const [index, update] = useState(empty)
  const [offline, fail] = useState(false)
  const [nonce, reload] = useState(0)
  const version = useRef(-1)
  useEffect(() => {
    if (!local) return
    const abort = new AbortController()
    let timer: number
    async function tick(refresh: boolean) {
      let delay = 15000
      try {
        const r = await fetch(
          './api/index?' + (refresh ? 'refresh=1' : 'version=' + version.current),
          { headers, signal: abort.signal },
        )
        if (!r.ok) throw Error()
        if (r.status !== 204) {
          const data: IndexData = await r.json()
          version.current = data.version
          update(data)
          if (data.scanning) delay = 1200
        }
        fail(false)
      } catch {
        if (!abort.signal.aborted) fail(true)
      }
      if (!abort.signal.aborted) timer = window.setTimeout(() => tick(false), delay)
    }
    void tick(nonce > 0)
    return () => {
      abort.abort()
      clearTimeout(timer)
    }
  }, [nonce])
  return { index, offline, refresh: () => reload((n) => n + 1) }
}
export async function loadSession(id: string, reveal = false): Promise<Recording> {
  if (local) {
    const r = await fetch(
      './api/session?id=' + encodeURIComponent(id) + (reveal ? '&chat=1' : ''),
      { headers },
    )
    if (!r.ok) throw Error()
    return r.json()
  }
  const record = samples.find((s) => s.id === id)!
  return reveal
    ? record
    : { ...record, events: record.events.map((e) => ({ ...e, text: undefined })) }
}
