import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  ArrowLeftRight,
  Check,
  ChevronDown,
  ClipboardCopy,
  Download,
  Play,
  SlidersHorizontal,
  Upload,
  X,
  Trash2,
} from 'lucide-react'
import type { Span, Trace } from './types'
import type { Side, Pair } from './comparisonTypes'
import { Inspector } from './Inspector'
import { DualTimeline } from './DualTimeline'
import { SpanDiff } from './SpanDiff'
import { MetricStrip } from './MetricStrip'
import { summarize } from './metrics'
import { align } from './align'
import { report } from './report'
import './compare.css'

type Props = {
  a: Trace
  b: Trace
  examples: Trace[]
  imported: Trace[]
  onPick: (side: Side, trace: Trace) => void
  onSwap: () => void
  onLoad: (side: Side, files?: File[]) => void
  onReplay: (trace: Trace, span?: Span) => void
  onClear: () => void
  rates: Map<Trace, number>
  setRates: (rates: Map<Trace, number>) => void
}

const sides: Side[] = ['a', 'b']
const label = { a: 'Baseline', b: 'Candidate' }

function Badge({ side }: { side: Side }) {
  return <span className={'vers vers-' + side}>{side.toUpperCase()}</span>
}

function Modal({
  title,
  onClose,
  children,
}: {
  title: string
  onClose: () => void
  children: ReactNode
}) {
  const el = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    el.current?.showModal()
  }, [])
  return (
    <dialog
      className="cmpDialog"
      ref={el}
      aria-label={title}
      onCancel={onClose}
      onClick={(e) => {
        if (e.target === el.current) onClose()
      }}
    >
      <div>
        <header>
          <h2>{title}</h2>
          <button aria-label="Close comparison dialog" onClick={onClose}>
            <X size={19} />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  )
}

function RunSelect({ side, props }: { side: Side; props: Props }) {
  const { examples, imported, onLoad, onPick, onReplay } = props
  const trace = props[side]
  const all = [...examples, ...imported]
  const [drag, setDrag] = useState(false)
  function opt(t: Trace, i: number) {
    return (
      <option key={i} value={i} disabled={t === props[side === 'a' ? 'b' : 'a']}>
        {t.name} · {t.id}
        {i >= examples.length ? ' · #' + (i - examples.length + 1) : ''}
      </option>
    )
  }
  return (
    <div
      className={'chooseRun' + (drag ? ' drag' : '')}
      onDragOver={(e) => {
        e.preventDefault()
        setDrag(true)
      }}
      onDragLeave={() => setDrag(false)}
      onDrop={(e) => {
        e.stopPropagation()
        e.preventDefault()
        setDrag(false)
        if (e.dataTransfer.files.length) onLoad(side, [...e.dataTransfer.files])
      }}
    >
      <Badge side={side} />
      <div className="chooseTitle">
        <small>
          {label[side]}{' '}
          <span>
            {examples.includes(trace) ? 'Demo' : '#' + (imported.indexOf(trace) + 1)} · {trace.id}
          </span>
        </small>
        <strong>
          <span>{trace.name}</span>
          <ChevronDown size={16} />
        </strong>
        <select
          aria-label={label[side] + ' run'}
          title={'Choose ' + label[side].toLowerCase()}
          value={all.indexOf(trace)}
          onChange={(e) => onPick(side, all[Number(e.target.value)])}
        >
          {imported.length > 0 && (
            <optgroup label="Imported">
              {imported.map((t, i) => opt(t, i + examples.length))}
            </optgroup>
          )}
          <optgroup label="Demos">{examples.map(opt)}</optgroup>
        </select>
      </div>
      <button
        title={'Import ' + label[side].toLowerCase()}
        aria-label={'Import ' + label[side].toLowerCase()}
        onClick={() => onLoad(side)}
      >
        <Upload size={16} />
      </button>
      <button
        title={'Replay ' + label[side].toLowerCase()}
        aria-label={'Replay ' + label[side].toLowerCase()}
        onClick={() => onReplay(trace)}
      >
        <Play size={15} />
      </button>
    </div>
  )
}

export function Compare(props: Props) {
  const { a, b, rates, setRates } = props
  const [modal, setModal] = useState<'rates' | 'report' | Pair>()
  const [copied, setCopied] = useState(false)
  const left = useMemo(() => summarize(a, rates.get(a)), [a, rates])
  const right = useMemo(() => summarize(b, rates.get(b)), [b, rates])
  const pairs = useMemo(() => align(a, b), [a, b])
  const text = useMemo(() => report(left, right, pairs), [left, right, pairs])
  const close = () => {
    setModal(undefined)
    setCopied(false)
  }
  function inspect(side: Side, span: Span) {
    const pair = pairs.find((p) => p[side] === span)
    if (pair) setModal(pair)
  }
  function save() {
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([text], { type: 'text/markdown' }))
    link.download = 'trace-comparison.md'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  }
  return (
    <main className="wrap compare">
      <div className="cmpHeading">
        <h1>Compare runs</h1>
        <div className="cmpButtons">
          {props.imported.length > 0 && (
            <button
              className="cmpBtn"
              title="Clear imported traces"
              aria-label="Clear imported traces"
              onClick={props.onClear}
            >
              <Trash2 size={15} />
            </button>
          )}
          <button
            className="cmpBtn"
            aria-label="Cost settings"
            title="Cost settings"
            onClick={() => setModal('rates')}
          >
            <SlidersHorizontal size={15} />
            <span>Cost settings</span>
          </button>
          <button
            className="cmpBtn"
            aria-label="Share summary"
            title="Share summary"
            onClick={() => setModal('report')}
          >
            <ClipboardCopy size={15} />
            <span>Share summary</span>
          </button>
        </div>
      </div>
      <div className="chooseBoth">
        <RunSelect side="a" props={props} />
        <button className="swap" aria-label="Swap runs" title="Swap runs" onClick={props.onSwap}>
          <ArrowLeftRight size={17} />
        </button>
        <RunSelect side="b" props={props} />
      </div>
      <MetricStrip a={left} b={right} />
      <DualTimeline a={a} b={b} onInspect={inspect} />
      <SpanDiff pairs={pairs} onInspect={setModal} />
      <p className="cmpHint">
        Changes show B minus A. Spans match by parent, name, kind and occurrence. Select a row to
        inspect both calls.
      </p>
      {modal === 'rates' && (
        <Modal title="Cost settings" onClose={close}>
          <form
            className="cmpForm"
            onSubmit={(e) => {
              e.preventDefault()
              const fields = new FormData(e.currentTarget)
              const next = new Map(rates)
              for (const side of sides) {
                const raw = fields.get(side)
                if (raw === null) continue
                if (raw === '') next.delete(props[side])
                else next.set(props[side], Number(raw))
              }
              setRates(next)
              close()
            }}
          >
            <p>
              Enter a blended USD rate per million tokens for runs without recorded costs. Estimates
              require complete token counts. Leave a rate blank to keep the cost unknown.
            </p>
            {sides.map((side) => {
              const t = props[side]
              const raw = summarize(t)
              const why =
                raw.cost.source !== 'missing'
                  ? 'Recorded costs take precedence.'
                  : raw.tokens.source !== 'recorded'
                    ? 'Complete token usage required.'
                    : ''
              return (
                <label key={side}>
                  <span>
                    <Badge side={side} />
                    {label[side]} · USD / 1M tokens
                  </span>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    max="1000000000"
                    name={side}
                    disabled={!!why}
                    defaultValue={rates.get(t)}
                    placeholder="No estimate"
                  />
                  {why && <small>{why}</small>}
                </label>
              )
            })}
            <button className="cmpBtn primary">Apply rates</button>
          </form>
        </Modal>
      )}
      {modal === 'report' && (
        <Modal title="Share summary" onClose={close}>
          <div className="cmpForm">
            <p>
              Review the Markdown below. It includes aggregate metrics and counts only. Trace names,
              IDs, prompts and error text stay out of the report.
            </p>
            <textarea
              readOnly
              aria-label="Comparison Markdown"
              value={text}
              onFocus={(e) => e.target.select()}
            />
            <div className="cmpButtons">
              <button className="cmpBtn" onClick={save}>
                <Download size={15} />
                Save .md
              </button>
              <button
                className="cmpBtn primary"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(text)
                    setCopied(true)
                  } catch {
                    document.querySelector<HTMLTextAreaElement>('.cmpForm textarea')?.focus()
                  }
                }}
              >
                {copied ? <Check size={15} /> : <ClipboardCopy size={15} />}
                {copied ? 'Copied' : 'Copy Markdown'}
              </button>
            </div>
          </div>
        </Modal>
      )}
      {modal && typeof modal === 'object' && (
        <Modal title="Compare spans" onClose={close}>
          <div className="cmpPair">
            {sides.map((side) => {
              const span = modal[side]
              return (
                <section key={side}>
                  <header>
                    <Badge side={side} />
                    {label[side]}
                    {span && (
                      <button className="cmpBtn" onClick={() => props.onReplay(props[side], span)}>
                        <Play size={13} />
                        Replay
                      </button>
                    )}
                  </header>
                  {span ? (
                    <Inspector trace={props[side]} span={span} onSelect={(s) => inspect(side, s)} />
                  ) : (
                    <p>No matching span in this run.</p>
                  )}
                </section>
              )
            })}
          </div>
        </Modal>
      )}
    </main>
  )
}
