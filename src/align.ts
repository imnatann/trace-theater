import type { Pair } from './comparisonTypes.ts'
import type { Span, Trace } from './types.ts'

type Change = Pair['change']

interface Node {
  span: Span
  children: Node[]
}

interface Task {
  a?: Node
  b?: Node
  depth: number
}

// kind + exact name + retry flag; retries never align with non-retries
const bucket = (s: Span) => JSON.stringify([s.kind, s.name, !!s.retryOf])

function change(a: Span, b: Span): Change {
  if (a.status === 'error' && b.status === 'ok') return 'fixed'
  if (a.status === 'ok' && b.status === 'error') return 'regressed'
  const same =
    a.start === b.start &&
    a.end - a.start === b.end - b.start &&
    a.error === b.error &&
    a.tokens === b.tokens &&
    (a.tokensPartial ?? false) === (b.tokensPartial ?? false) &&
    a.costUsd === b.costUsd
  return same ? 'unchanged' : 'changed'
}

function tree(t: Trace): Node[] {
  const nodes = new Map<string, Node>()
  const roots: Node[] = []
  for (const span of t.spans) nodes.set(span.id, { span, children: [] })
  for (const span of t.spans) {
    const node = nodes.get(span.id)!
    const parent = span.parentId !== undefined ? nodes.get(span.parentId) : undefined
    if (parent && parent !== node) parent.children.push(node)
    else roots.push(node)
  }
  return roots
}

// Push child tasks in reverse so the LIFO stack visits them in tree order:
// a's children in sequence (matched or removed), then b-only additions.
function schedule(stack: Task[], aKids: Node[], bKids: Node[], depth: number) {
  if (!aKids.length && !bKids.length) return
  const byB = new Map<string, Node[]>()
  for (const nb of bKids) {
    const k = bucket(nb.span)
    const list = byB.get(k)
    if (list) list.push(nb)
    else byB.set(k, [nb])
  }
  const seenA = new Map<string, number>()
  const seenB = new Map<string, number>()
  const tasks: Task[] = []
  for (const na of aKids) {
    const k = bucket(na.span)
    const i = seenA.get(k) ?? 0
    seenA.set(k, i + 1)
    const match = byB.get(k)?.[i]
    tasks.push(match ? { a: na, b: match, depth } : { a: na, depth })
  }
  for (const nb of bKids) {
    const k = bucket(nb.span)
    const i = seenB.get(k) ?? 0
    seenB.set(k, i + 1)
    if (i >= (seenA.get(k) ?? 0)) tasks.push({ b: nb, depth })
  }
  for (let i = tasks.length - 1; i >= 0; i--) stack.push(tasks[i])
}

export function align(a: Trace, b: Trace): Pair[] {
  const out: Pair[] = []
  const stack: Task[] = []
  const rootsA = tree(a)
  const rootsB = tree(b)
  if (
    rootsA.length === 1 &&
    rootsB.length === 1 &&
    rootsA[0].span.kind === 'agent' &&
    rootsB[0].span.kind === 'agent'
  ) {
    stack.push({ a: rootsA[0], b: rootsB[0], depth: 0 })
  } else {
    schedule(stack, rootsA, rootsB, 0)
  }
  while (stack.length) {
    const { a: na, b: nb, depth } = stack.pop()!
    const key = String(out.length)
    if (na && nb) out.push({ key, a: na.span, b: nb.span, depth, change: change(na.span, nb.span) })
    else if (na) out.push({ key, a: na.span, depth, change: 'removed' })
    else out.push({ key, b: nb!.span, depth, change: 'added' })
    schedule(stack, na?.children ?? [], nb?.children ?? [], depth + 1)
  }
  return out
}
