import { formatMetric } from './metrics'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  Bot,
  Boxes,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Database,
  RotateCcw,
  Sparkles,
  Wrench,
} from 'lucide-react'
import { time } from './types'
import type { Kind, Span, Trace } from './types'
import './inspector.css'

const TABS = ['Overview', 'Attributes', 'Raw'] as const
type Tab = (typeof TABS)[number]

const KIND_ICON: Record<Kind, typeof Bot> = {
  agent: Bot,
  llm: Sparkles,
  tool: Wrench,
  retrieval: Database,
  other: Boxes,
}

function stringify(value: unknown, space = 2): string | undefined {
  if (value === undefined) return undefined
  try {
    return JSON.stringify(value, (_k, v: unknown) => (typeof v === 'bigint' ? `${v}n` : v), space)
  } catch {
    return String(value)
  }
}

const TOKEN_SOURCE =
  /("(?:\\.|[^"\\])*")|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|\b(true|false|null)\b|([{}[\],:])/g

interface Tok {
  t: string
  c: string
}

function tokenize(text: string): Tok[] {
  if (text.length > 24000)
    return [{ t: text.slice(0, 24000) + '\n… Preview truncated. Copy for full JSON.', c: '' }]
  const out: Tok[] = []
  const re = new RegExp(TOKEN_SOURCE.source, 'g')
  let last = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) {
    const i = m.index
    if (i > last) out.push({ t: text.slice(last, i), c: '' })
    if (m[1] !== undefined) {
      out.push({ t: m[0], c: /^\s*:/.test(text.slice(re.lastIndex)) ? 'key' : 'str' })
    } else if (m[2] !== undefined) {
      out.push({ t: m[0], c: 'num' })
    } else if (m[3] !== undefined) {
      out.push({ t: m[0], c: m[3] === 'null' ? 'null' : 'bool' })
    } else {
      out.push({ t: m[0], c: 'punct' })
    }
    last = re.lastIndex
  }
  if (last < text.length) out.push({ t: text.slice(last), c: '' })
  return out
}

function Highlight({ text }: { text: string }) {
  const parts = useMemo(() => tokenize(text), [text])
  return (
    <>
      {parts.map((p, i) =>
        p.c ? (
          <span key={i} className={`insp-tok-${p.c}`}>
            {p.t}
          </span>
        ) : (
          p.t
        ),
      )}
    </>
  )
}

function JsonBlock({ text }: { text: string }) {
  return (
    <pre className="insp-code">
      <code>
        <Highlight text={text} />
      </code>
    </pre>
  )
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    // Clipboard API unavailable (insecure context / permission denied); try legacy path.
  }
  try {
    const el = document.createElement('textarea')
    el.value = text
    el.setAttribute('readonly', '')
    el.style.position = 'fixed'
    el.style.opacity = '0'
    document.body.appendChild(el)
    el.select()
    const ok = document.execCommand('copy')
    el.remove()
    return ok
  } catch {
    return false
  }
}

function useCopy() {
  const [copied, setCopied] = useState<string | null>(null)
  const timer = useRef<number | undefined>(undefined)

  useEffect(() => () => window.clearTimeout(timer.current), [])

  const reset = () => {
    window.clearTimeout(timer.current)
    setCopied(null)
  }

  const copy = (key: string, text: string) => {
    void copyText(text).then((ok) => {
      if (!ok) return
      setCopied(key)
      window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => setCopied(null), 1600)
    })
  }

  return { copied, copy, reset }
}

function CopyButton({
  k,
  text,
  label,
  copied,
  onCopy,
  small,
}: {
  k: string
  text: string
  label: string
  copied: string | null
  onCopy: (key: string, text: string) => void
  small?: boolean
}) {
  const done = copied === k
  return (
    <button
      type="button"
      className={`${small ? 'insp-icon-btn sm' : 'insp-icon-btn'}${done ? ' done' : ''}`}
      aria-label={done ? 'Copied' : label}
      title={done ? 'Copied' : label}
      onClick={() => onCopy(k, text)}
    >
      {done ? (
        <Check size={small ? 13 : 15} aria-hidden />
      ) : (
        <Copy size={small ? 13 : 15} aria-hidden />
      )}
    </button>
  )
}

export function Inspector({
  trace,
  span,
  onSelect,
}: {
  trace: Trace
  span: Span
  onSelect: (span: Span) => void
}) {
  const [tab, setTab] = useState<Tab>('Overview')
  const { copied, copy, reset } = useCopy()
  const panelId = useId()

  useEffect(() => {
    setTab('Overview')
    reset()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [span.id])

  const index = trace.spans.findIndex((s) => s.id === span.id)
  const prev = index > 0 ? trace.spans[index - 1] : undefined
  const next = index >= 0 && index < trace.spans.length - 1 ? trace.spans[index + 1] : undefined
  const retries = trace.spans.filter((s) => s.retryOf === span.id)
  const origin = span.retryOf ? trace.spans.find((s) => s.id === span.retryOf) : undefined

  const rawText = useMemo(() => stringify(span, 2) ?? '{}', [span])
  const inputText = useMemo(() => stringify(span.input, 2), [span.input])
  const outputText = useMemo(() => stringify(span.output, 2), [span.output])
  const attrs = useMemo(
    () => (span.attributes ? Object.entries(span.attributes) : []),
    [span.attributes],
  )

  const Icon = KIND_ICON[span.kind] ?? Boxes
  const hasError = span.status === 'error' || !!span.error
  const dur = Math.max(0, span.end - span.start)

  return (
    <aside className="insp" aria-label="Span details">
      <header className="insp-head">
        <h2 className="insp-title">Span details</h2>
        <div className="insp-actions">
          <CopyButton
            k="span"
            text={rawText}
            label="Copy span JSON"
            copied={copied}
            onCopy={copy}
          />
          <button
            type="button"
            className="insp-icon-btn"
            aria-label="Previous span"
            title="Previous span"
            disabled={!prev}
            onClick={() => prev && onSelect(prev)}
          >
            <ChevronUp size={15} aria-hidden />
          </button>
          <button
            type="button"
            className="insp-icon-btn"
            aria-label="Next span"
            title="Next span"
            disabled={!next}
            onClick={() => next && onSelect(next)}
          >
            <ChevronDown size={15} aria-hidden />
          </button>
        </div>
      </header>

      <div className="insp-body">
        <div className="insp-top">
          <span className="insp-tile" data-kind={span.kind} aria-hidden>
            <Icon size={20} strokeWidth={2.2} />
          </span>
          <div className="insp-summary">
            <div className="insp-name-row">
              <h3 className="insp-name">{span.name}</h3>
              <span className={`insp-badge ${hasError ? 'err' : 'ok'}`}>
                {hasError ? 'Error' : 'Success'}
              </span>
            </div>
            <div className="insp-meta">
              <span>
                <span className="insp-meta-k">Start</span> {time(span.start)}
              </span>
              <span>
                <span className="insp-meta-k">Duration</span> {time(dur)}
              </span>
              {span.costUsd !== undefined && (
                <span>
                  <span className="insp-meta-k">Cost</span> {formatMetric('cost', span.costUsd)}
                </span>
              )}
              {span.tokens !== undefined && (
                <span>
                  <span className="insp-meta-k">Tokens</span> {span.tokens.toLocaleString()}
                  {span.tokensPartial ? ' partial' : ''}
                </span>
              )}
            </div>
            {span.retryOf &&
              (origin ? (
                <button type="button" className="insp-origin" onClick={() => onSelect(origin)}>
                  <RotateCcw size={12} aria-hidden /> Retry of {origin.name}
                </button>
              ) : (
                <span className="insp-origin static">Retry of {span.retryOf}</span>
              ))}
          </div>
        </div>

        <div className="insp-tabs" role="tablist" aria-label="Span views">
          {TABS.map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              id={`${panelId}-${t}`}
              aria-selected={tab === t}
              aria-controls={panelId}
              className={`insp-tab${tab === t ? ' active' : ''}`}
              onClick={() => setTab(t)}
            >
              {t}
            </button>
          ))}
        </div>

        <div
          className="insp-panel"
          id={panelId}
          role="tabpanel"
          aria-labelledby={`${panelId}-${tab}`}
        >
          {tab === 'Overview' && (
            <>
              {hasError && (
                <div className="insp-error" role="alert">
                  <AlertCircle size={16} aria-hidden className="insp-error-icon" />
                  <div className="insp-error-body">
                    <p className="insp-error-msg">
                      {span.error ?? 'Span failed without an error message.'}
                    </p>
                    {retries.map((retry) => (
                      <button
                        key={retry.id}
                        type="button"
                        className="insp-retry"
                        onClick={() => onSelect(retry)}
                      >
                        <RotateCcw size={12} aria-hidden /> View retry
                        {retry.start >= span.end && ' after ' + time(retry.start - span.end)}
                        {' · '}
                        {retry.status === 'ok' ? 'Succeeded' : 'Failed'}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <section className="insp-section">
                <div className="insp-sec-head">
                  <h4 className="insp-sec-title">Input</h4>
                  {inputText !== undefined && (
                    <CopyButton
                      small
                      k="input"
                      text={inputText}
                      label="Copy input JSON"
                      copied={copied}
                      onCopy={copy}
                    />
                  )}
                </div>
                {inputText === undefined ? (
                  <p className="insp-empty">No input recorded.</p>
                ) : (
                  <JsonBlock text={inputText} />
                )}
              </section>

              <section className="insp-section">
                <div className="insp-sec-head">
                  <h4 className="insp-sec-title">Output</h4>
                  {outputText !== undefined && (
                    <CopyButton
                      small
                      k="output"
                      text={outputText}
                      label="Copy output JSON"
                      copied={copied}
                      onCopy={copy}
                    />
                  )}
                </div>
                {outputText === undefined ? (
                  <p className="insp-empty">No output recorded.</p>
                ) : (
                  <JsonBlock text={outputText} />
                )}
              </section>
            </>
          )}

          {tab === 'Attributes' &&
            (attrs.length === 0 ? (
              <p className="insp-empty">No attributes recorded.</p>
            ) : (
              <dl className="insp-attrs">
                {attrs.map(([key, value]) => (
                  <div className="insp-attr" key={key}>
                    <dt>{key}</dt>
                    <dd>
                      {typeof value === 'string' ? (
                        value
                      ) : (
                        <Highlight text={stringify(value, 0) ?? 'undefined'} />
                      )}
                    </dd>
                  </div>
                ))}
              </dl>
            ))}

          {tab === 'Raw' && <JsonBlock text={rawText} />}
        </div>
      </div>
    </aside>
  )
}
