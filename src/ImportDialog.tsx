import { useCallback, useEffect, useRef, useState, type ChangeEvent, type DragEvent } from 'react'
import { AlertCircle, Download, FileJson, Loader2, Lock, Upload, X } from 'lucide-react'
import { parseTraces } from './parse'
import type { Trace } from './types'
import './import.css'

const MAX_BYTES = 10 * 1024 * 1024

type Tab = 'file' | 'paste'
type Source = { kind: 'file'; files: File[] } | { kind: 'paste'; text: string }

function formatBytes(n: number): string {
  if (n >= 1048576) return (n / 1048576).toFixed(1) + ' MB'
  if (n >= 1024) return Math.round(n / 1024) + ' KB'
  return n + ' B'
}

function validateFile(file: File): void {
  const name = file.name.toLowerCase()
  if (!name.endsWith('.json') && !name.endsWith('.jsonl')) {
    throw new Error(`Unsupported file "${file.name}". Choose a .json or .jsonl file.`)
  }
  if (file.size === 0) throw new Error(`"${file.name}" is empty.`)
  if (file.size > MAX_BYTES) {
    throw new Error(`"${file.name}" is ${formatBytes(file.size)} — the limit is 10 MB.`)
  }
}

export function ImportDialog({
  onClose,
  onImport,
  initialFiles,
  target,
}: {
  onClose: () => void
  onImport: (traces: Trace[]) => void
  initialFiles?: File[]
  target?: 'a' | 'b'
}) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const seqRef = useRef(0)
  const lastRef = useRef<Source | null>(null)
  const startedRef = useRef(false)
  const [tab, setTab] = useState<Tab>('file')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [fileName, setFileName] = useState<string | null>(null)
  const [text, setText] = useState('')
  const [dragOver, setDragOver] = useState(false)

  useEffect(() => {
    const d = dialogRef.current
    if (!d) return
    if (!d.open) d.showModal()
    return () => {
      if (d.open) d.close()
    }
  }, [])

  const run = useCallback(
    async (source: Source) => {
      lastRef.current = source
      const seq = ++seqRef.current
      setBusy(true)
      setError(null)
      try {
        let contents: string[]
        if (source.kind === 'file') {
          if (source.files.length > (target ? 1 : 2))
            throw new Error(target ? 'Select one file for this run.' : 'Choose at most two files.')
          source.files.forEach(validateFile)
          setFileName(source.files.map((f) => f.name).join(' · '))
          contents = await Promise.all(source.files.map((f) => f.text()))
        } else {
          contents = [source.text]
          if (new Blob(contents).size > MAX_BYTES) throw new Error('Pasted data exceeds 10 MB.')
        }
        if (seq !== seqRef.current) return
        if (contents.some((t) => !t.trim()))
          throw new Error('Nothing to import — the input is empty.')
        let traces: Trace[]
        try {
          const batches = contents.map((t) => parseTraces(t))
          // Each file supplies its first run to a comparison, even for overlapping trace IDs.
          traces = [
            ...batches.map((batch) => batch[0]),
            ...batches.flatMap((batch) => batch.slice(1)),
          ]
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e)
          throw new Error(e instanceof SyntaxError ? `Invalid JSON: ${msg}` : msg)
        }
        if (seq !== seqRef.current) return
        if (!Array.isArray(traces) || traces.length === 0) {
          throw new Error('No traces found in this input.')
        }
        setBusy(false)
        onImport(traces)
        onClose()
      } catch (e) {
        if (seq !== seqRef.current) return
        setBusy(false)
        setError(e instanceof Error ? e.message : String(e))
      }
    },
    [onImport, onClose, target],
  )

  useEffect(() => {
    if (startedRef.current) return
    startedRef.current = true
    if (initialFiles) void run({ kind: 'file', files: initialFiles })
  }, [initialFiles, run])

  const pick = (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? [])
    e.target.value = ''
    if (files.length) void run({ kind: 'file', files })
  }

  const drop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setDragOver(false)
    const files = Array.from(e.dataTransfer.files)
    if (files.length) void run({ kind: 'file', files })
  }

  const switchTab = (next: Tab) => {
    seqRef.current++
    setBusy(false)
    setTab(next)
    setError(null)
  }

  const close = () => {
    seqRef.current++
    onClose()
  }

  return (
    <dialog
      ref={dialogRef}
      className="tt-import-dialog"
      aria-labelledby="tt-import-title"
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
    >
      <div className="tt-import-shell">
        <header className="tt-import-head">
          <div>
            <h2 id="tt-import-title" className="tt-import-title">
              {target ? 'Import ' + (target === 'a' ? 'baseline' : 'candidate') : 'Import traces'}
            </h2>
            <p className="tt-import-sub">
              {target
                ? 'The first trace will fill this side.'
                : 'Open two files to compare them in order, A then B.'}
            </p>
          </div>
          <button
            type="button"
            className="tt-import-close"
            onClick={close}
            aria-label="Close import dialog"
          >
            <X size={18} />
          </button>
        </header>

        <div className="tt-import-tabs" role="tablist" aria-label="Import method">
          <button
            type="button"
            role="tab"
            id="tt-import-tab-file"
            aria-selected={tab === 'file'}
            aria-controls="tt-import-panel"
            className={'tt-import-tab' + (tab === 'file' ? ' is-active' : '')}
            onClick={() => switchTab('file')}
          >
            Upload file
          </button>
          <button
            type="button"
            role="tab"
            id="tt-import-tab-paste"
            aria-selected={tab === 'paste'}
            aria-controls="tt-import-panel"
            className={'tt-import-tab' + (tab === 'paste' ? ' is-active' : '')}
            onClick={() => switchTab('paste')}
          >
            Paste JSON
          </button>
        </div>

        <div
          id="tt-import-panel"
          role="tabpanel"
          aria-labelledby={tab === 'file' ? 'tt-import-tab-file' : 'tt-import-tab-paste'}
          className="tt-import-body"
        >
          {tab === 'file' ? (
            <div
              className={'tt-import-drop' + (dragOver ? ' is-over' : '') + (busy ? ' is-busy' : '')}
              onDragOver={(e) => {
                e.preventDefault()
                setDragOver(true)
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={drop}
            >
              <input
                ref={inputRef}
                type="file"
                multiple={!target}
                accept=".json,.jsonl,application/json"
                className="tt-import-input"
                onChange={pick}
                tabIndex={-1}
                aria-hidden="true"
              />
              <span className="tt-import-drop-icon">
                {busy ? <Loader2 size={26} className="tt-import-spin" /> : <Upload size={26} />}
              </span>
              <p className="tt-import-drop-title">
                {busy
                  ? 'Reading traces…'
                  : target
                    ? 'Drop a trace file here'
                    : 'Drop one or two trace files here'}
              </p>
              <p className="tt-import-hint">
                or{' '}
                <button
                  type="button"
                  className="tt-import-link"
                  onClick={() => inputRef.current?.click()}
                  disabled={busy}
                >
                  browse files
                </button>
              </p>
              <p className="tt-import-hint tt-import-meta">
                .json or .jsonl · OTLP or Trace Theater · up to 10 MB each
              </p>
              {fileName && (
                <p className="tt-import-filename">
                  <FileJson size={14} />
                  <span>{fileName}</span>
                </p>
              )}
            </div>
          ) : (
            <div className="tt-import-paste">
              <label htmlFor="tt-import-text" className="tt-import-label">
                Trace JSON
              </label>
              <textarea
                id="tt-import-text"
                className="tt-import-textarea"
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder='{"id":"t","name":"Demo","spans":[{"id":"s","name":"Run","kind":"agent","start":0,"end":100,"status":"ok"}]}'
                spellCheck={false}
                disabled={busy}
              />
              <button
                type="button"
                className="tt-import-primary"
                disabled={busy || !text.trim()}
                onClick={() => void run({ kind: 'paste', text })}
              >
                {busy && <Loader2 size={15} className="tt-import-spin" />}
                Import pasted JSON
              </button>
            </div>
          )}

          {error && (
            <div className="tt-import-error" role="alert">
              <AlertCircle size={16} className="tt-import-error-icon" />
              <div className="tt-import-error-body">
                <p>{error}</p>
                {lastRef.current && (
                  <button
                    type="button"
                    className="tt-import-link"
                    disabled={busy}
                    onClick={() => lastRef.current && void run(lastRef.current)}
                  >
                    Try again
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        <footer className="tt-import-foot">
          <p className="tt-import-privacy">
            <Lock size={13} />
            Local only — files are parsed in your browser and never uploaded.
          </p>
          <a className="tt-import-example" href="./examples/research.json" download>
            <Download size={13} />
            Example file
          </a>
        </footer>
      </div>
    </dialog>
  )
}
