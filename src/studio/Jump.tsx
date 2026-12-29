import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, Search, CornerDownLeft, Layers, X } from 'lucide-react'
import type { Summary } from './data'

export function Jump({
  pages,
  close,
  go,
  inspect,
  rows,
}: {
  pages: ReadonlyArray<readonly [string, string, typeof Search]>
  close: () => void
  go: (view: string) => void
  inspect: (id: string) => void
  rows: Summary[]
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const [q, query] = useState(''),
    [cursor, highlight] = useState(0)
  useEffect(() => {
    ref.current?.showModal()
  }, [])
  const matches = (s: string) => s.toLowerCase().includes(q.toLowerCase().trim())
  const actions = [
    ...pages
      .filter((p) => matches(p[1]))
      .map(([id, label, Icon]) => ({ id, label, Icon, caption: 'Go to page', open: () => go(id) })),
    ...rows
      .filter((s) =>
        [
          s.repo,
          s.id,
          s.harness,
          ...s.models.map((b) => b.name),
          ...s.tools.map((b) => b.name),
        ].some(matches),
      )
      .slice(0, 12)
      .map((s) => ({
        id: s.id,
        label: s.repo,
        Icon: Layers,
        caption: s.harness + ' · ' + new Date(s.started).toLocaleString(),
        open: () => inspect(s.id),
      })),
  ]
  const ix = Math.min(cursor, actions.length - 1)
  useEffect(() => {
    ref.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' })
  }, [ix])
  function choose(i: number) {
    if (actions[i]) {
      close()
      actions[i].open()
    }
  }
  return (
    <dialog
      className="jump"
      aria-label="Quick search"
      ref={ref}
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <div>
        <label>
          <Search size={20} />
          <input
            aria-label="Find pages and sessions"
            autoFocus
            placeholder="Find a page, repository, model or tool…"
            value={q}
            onChange={(e) => {
              highlight(0)
              query(e.target.value)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') choose(ix)
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault()
                highlight(
                  (ix + (e.key === 'ArrowUp' ? -1 : 1) + actions.length) % (actions.length || 1),
                )
              }
            }}
          />
          <button aria-label="Close search" onClick={close}>
            <X size={16} />
          </button>
        </label>
        <div role="listbox" aria-label="Results">
          {actions.map(({ id, label, Icon, caption }, i) => (
            <button role="option" aria-selected={ix === i} key={id} onClick={() => choose(i)}>
              <Icon size={16} />
              <span>{label}</span>
              <small>{caption}</small>
              {i === ix ? <CornerDownLeft size={14} /> : <ArrowUpRight size={14} />}
            </button>
          ))}
          {!actions.length && (
            <p className="tt-note">No matching pages or sessions in this view.</p>
          )}
        </div>
      </div>
    </dialog>
  )
}
