import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  AlertTriangle,
  Check,
  ChevronDown,
  Clock3,
  Copy,
  Download,
  Keyboard,
  Layers3,
  Moon,
  ShieldCheck,
  Sun,
  Trash2,
  Upload,
  X,
  Coins,
} from 'lucide-react'
import { duration, time, type Trace, type Span } from './types'
import { firstFocus, atTime, nextError } from './playback'
import { Inspector } from './Inspector'
import { Waterfall } from './Waterfall'
import { Player } from './Player'
import { ImportDialog } from './ImportDialog'

function Shortcuts({ close }: { close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    ref.current?.showModal()
  }, [])
  return (
    <dialog className="help" aria-label="Keyboard shortcuts" ref={ref} onCancel={close}>
      <div>
        <strong>Keyboard shortcuts</strong>
        <button aria-label="Close" onClick={close}>
          <X size={18} />
        </button>
      </div>
      {Object.entries({
        Space: 'Play or pause',
        '←  →': 'Previous or next span',
        E: 'Jump to error',
        '/': 'Search spans',
        '?': 'Show shortcuts',
        Esc: 'Close dialog',
      }).map(([k, v]) => (
        <div key={k}>
          {v}
          <kbd>{k}</kbd>
        </div>
      ))}
    </dialog>
  )
}

function Stat({ icon, label, children }: { icon: ReactNode; label: string; children: ReactNode }) {
  return (
    <div className="stat">
      <span>
        {icon}
        {label}
      </span>
      <b>{children}</b>
    </div>
  )
}

function download(trace: Trace) {
  const a = document.createElement('a')
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(trace, null, 2)], { type: 'application/json' }),
  )
  a.href = url
  a.download = (trace.id.replace(/[^a-z0-9_-]/gi, '_').slice(0, 80) || 'trace') + '.json'
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function App({ examples }: { examples: Trace[] }) {
  const [imported, setImported] = useState<Trace[]>([])
  const [trace, setTrace] = useState(examples[0])
  const [selected, setSelected] = useState(firstFocus(trace))
  const [position, setPosition] = useState(selected.start)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(1)
  const [dark, setDark] = useState(false)
  const [picker, setPicker] = useState(false)
  const [help, setHelp] = useState(false)
  const [file, setFile] = useState<File | null | undefined>(undefined)
  const [copied, setCopied] = useState(false)
  const menu = useRef<HTMLDivElement>(null)
  const inspector = useRef<HTMLDivElement>(null)
  const pos = useRef(position)
  const total = useMemo(() => duration(trace), [trace])
  const errors = useMemo(() => trace.spans.filter((s) => s.status === 'error').length, [trace])
  const tokens = useMemo(
    () =>
      trace.spans.some((s) => s.tokens !== undefined)
        ? trace.spans.reduce((sum, s) => sum + (s.tokens ?? 0), 0)
        : undefined,
    [trace],
  )

  function focus(s: Span, ms = s.start) {
    setPlaying(false)
    setSelected(s)
    pos.current = ms
    setPosition(ms)
  }
  function change(t: Trace) {
    setTrace(t)
    focus(firstFocus(t))
    setPicker(false)
    setCopied(false)
  }
  function seek(ms: number) {
    const n = Math.max(0, Math.min(ms, total))
    focus(atTime(trace, n), n)
  }
  function step(delta: number) {
    const i = trace.spans.indexOf(selected) + delta
    focus(trace.spans[Math.max(0, Math.min(trace.spans.length - 1, i))])
  }
  function jump() {
    const error = nextError(trace, selected, position)
    if (error) focus(error)
  }
  function play() {
    if (!playing && position >= total) seek(0)
    setPlaying(!playing)
  }
  function showHelp() {
    setPlaying(false)
    setHelp(true)
  }
  useEffect(() => {
    if (!playing) return
    const start = performance.now(),
      from = pos.current
    let frame: number,
      last = 0
    function tick(now: number) {
      const n = Math.min(total, from + Math.max(0, now - start) * speed)
      if (now - last >= 32 || n >= total) {
        pos.current = n
        setPosition(n)
        setSelected(atTime(trace, n))
        last = now
      }
      if (n >= total) setPlaying(false)
      else frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [playing, speed, trace, total])

  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  }, [dark])
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.key === 'Escape') setPicker(false)
      if (
        e.altKey ||
        e.metaKey ||
        e.ctrlKey ||
        e.defaultPrevented ||
        document.querySelector('dialog[open]')
      )
        return
      if (
        (e.target as HTMLElement).closest(
          'input, textarea, select, [contenteditable=true], [role=slider]',
        )
      )
        return
      if (e.key === ' ' && !(e.target as HTMLElement).closest('button,a')) {
        e.preventDefault()
        play()
      }
      if (e.key === 'ArrowLeft') step(-1)
      if (e.key === 'ArrowRight') step(1)
      if (e.key.toLowerCase() === 'e') jump()
      if (e.key === '?') showHelp()
    }
    function outside(e: PointerEvent) {
      if (!menu.current?.contains(e.target as Node)) setPicker(false)
    }
    window.addEventListener('keydown', key)
    document.addEventListener('pointerdown', outside)
    return () => {
      window.removeEventListener('keydown', key)
      document.removeEventListener('pointerdown', outside)
    }
  })
  function option(t: Trace) {
    return (
      <button key={t.id} onClick={() => change(t)}>
        <span>{t.name}</span>
        {t === trace && <Check size={16} />}
      </button>
    )
  }
  return (
    <div
      className="app"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault()
        if (!help && file === undefined && e.dataTransfer.files[0]) {
          setPlaying(false)
          setFile(e.dataTransfer.files[0])
        }
      }}
    >
      <header className="mast">
        <div className="wrap">
          <div className="brand">
            <img src="./mark.svg" alt="" width="34" height="34" />
            Trace Theater
          </div>
          <div className="actions">
            <span className="privacy" title="Trace files stay in this tab">
              <ShieldCheck size={16} />
              Local only
            </span>
            <button
              title="Keyboard shortcuts (?)"
              aria-label="Keyboard shortcuts"
              onClick={showHelp}
            >
              <Keyboard size={19} />
            </button>
            <button title="Switch theme" aria-label="Switch theme" onClick={() => setDark(!dark)}>
              {dark ? <Sun size={18} /> : <Moon size={18} />}
            </button>
            <a
              title="GitHub repository"
              aria-label="GitHub repository"
              href="https://github.com/imnatann/trace-theater"
              target="_blank"
              rel="noreferrer"
            >
              <svg
                width="19"
                height="19"
                fill="currentColor"
                viewBox="0 0 16 16"
                aria-hidden="true"
              >
                <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.65 7.65 0 0 1 4 0c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
              </svg>
            </a>
            <button
              className="importBtn"
              onClick={() => {
                setPlaying(false)
                setFile(null)
              }}
            >
              <Upload size={16} />
              Import trace
            </button>
          </div>
        </div>
      </header>
      <main className="wrap">
        <div className="run">
          <div className="picker" ref={menu}>
            <div className="runTitle">
              <h1>
                <button
                  title="Switch trace"
                  aria-expanded={picker}
                  onClick={() => setPicker(!picker)}
                >
                  <span>{trace.name}</span>
                  <ChevronDown size={19} />
                </button>
              </h1>
              {examples.includes(trace) && <span className="demo">Demo</span>}
            </div>
            <div className="runId">
              <span>{trace.id}</span>
              <button
                aria-label="Copy trace ID"
                title="Copy trace ID"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(trace.id)
                    setCopied(true)
                    setTimeout(() => setCopied(false), 1800)
                  } catch {
                    window.prompt('Copy trace ID', trace.id)
                  }
                }}
              >
                {copied ? <Check size={14} /> : <Copy size={14} />}
              </button>
            </div>
            {picker && (
              <div className="pop">
                {imported.length > 0 && (
                  <>
                    <small>Imported</small>
                    {imported.map(option)}
                    <button
                      onClick={() => {
                        setImported([])
                        change(examples[0])
                      }}
                    >
                      <Trash2 size={14} />
                      Clear imported traces
                    </button>
                  </>
                )}
                <small>Demo traces</small>
                {examples.map(option)}
                <button
                  className="export"
                  onClick={() => {
                    download(trace)
                    setPicker(false)
                  }}
                >
                  <Download size={15} />
                  Export current trace
                </button>
              </div>
            )}
          </div>
          <div className="stats">
            <Stat icon={<Clock3 />} label="Duration">
              {time(total)}
            </Stat>
            <Stat icon={<Layers3 />} label="Spans">
              {trace.spans.length}
            </Stat>
            <Stat icon={<Coins />} label="Tokens">
              {tokens !== undefined ? tokens.toLocaleString('en-US') : '—'}
            </Stat>
            <Stat icon={<AlertTriangle />} label="Errors">
              <span style={{ color: errors ? 'var(--red)' : undefined }}>{errors}</span>
            </Stat>
          </div>
        </div>
        <Player
          trace={trace}
          position={position}
          playing={playing}
          speed={speed}
          onPlay={play}
          onSpeed={setSpeed}
          onSeek={seek}
          onStep={step}
          onError={jump}
        />
        <div className="panes">
          <Waterfall
            key={trace.id}
            trace={trace}
            selected={selected}
            position={position}
            onSeek={seek}
            onSelect={(s) => {
              focus(s)
              if (matchMedia('(max-width: 900px)').matches)
                inspector.current?.scrollIntoView({ block: 'start' })
            }}
          />
          <div className="detailWrap" ref={inspector}>
            <Inspector trace={trace} span={selected} onSelect={(s) => focus(s)} />
          </div>
        </div>
        <footer className="hints">
          <span>
            <kbd>Space</kbd> Play / pause
          </span>
          <span>
            <kbd>←</kbd>
            <kbd>→</kbd> Step through spans
          </span>
          <span>
            <kbd>E</kbd> Jump to error
          </span>
          <span>
            <kbd>/</kbd> Search
          </span>
        </footer>
      </main>
      {file !== undefined && (
        <ImportDialog
          initialFile={file ?? undefined}
          onClose={() => setFile(undefined)}
          onImport={(ts) => {
            setImported(ts)
            change(ts[0])
          }}
        />
      )}
      {help && <Shortcuts close={() => setHelp(false)} />}
    </div>
  )
}
