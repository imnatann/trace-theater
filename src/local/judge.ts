export type Trial = {
  ms: number
  tokens: number
  cost: number | null
  errors: number
  passed: boolean
  model: string
}

export type Verdict = {
  keep: boolean
  reason: string
}

const fail = (reason: string): Verdict => ({ keep: false, reason })

const valid = (t: Trial | null | undefined): string | null => {
  if (!t || typeof t !== 'object') return 'A trial is missing'
  if (typeof t.ms !== 'number' || !Number.isFinite(t.ms) || t.ms <= 0)
    return 'A duration is missing or invalid'
  if (
    typeof t.tokens !== 'number' ||
    !Number.isFinite(t.tokens) ||
    t.tokens <= 0 ||
    !Number.isInteger(t.tokens)
  )
    return 'A token count is missing or invalid'
  if (t.cost === null || t.cost === undefined) return 'A cost was not reported'
  if (typeof t.cost !== 'number' || !Number.isFinite(t.cost) || t.cost < 0)
    return 'A cost is invalid'
  if (
    typeof t.errors !== 'number' ||
    !Number.isFinite(t.errors) ||
    t.errors < 0 ||
    !Number.isInteger(t.errors)
  )
    return 'An error count is invalid'
  if (t.passed !== true) return 'Verification failed'
  if (typeof t.model !== 'string' || t.model.trim().length === 0) return 'A model name is blank'
  return null
}

const check = (trials: Trial[], model: string | undefined): string | null => {
  for (const t of trials) {
    const err = valid(t)
    if (err) return err
    if (t.model !== model) return 'The model names do not match'
  }
  return null
}

export function judge(before: Trial[], after: Trial[], requireGain = true): Verdict {
  if (!Array.isArray(before) || !Array.isArray(after)) return fail('Samples are missing')
  if (before.length === 0 || before.length !== after.length)
    return fail('The paired samples are missing or unequal')
  const model = before[0]?.model
  const beforeErr = check(before, model)
  if (beforeErr) return fail(beforeErr)
  const afterErr = check(after, model)
  if (afterErr) return fail(afterErr)
  let bt = 0
  let at = 0
  let bk = 0
  let ak = 0
  let bc = 0
  let ac = 0
  let be = 0
  let ae = 0
  let i = 0
  while (i < before.length) {
    const b = before[i]!
    const a = after[i]!
    if ((a.cost === 0) !== (b.cost === 0) || (a.cost === 0) !== (before[0].cost === 0))
      return fail('Cost coverage changed')
    if (a.ms > b.ms) return fail('A sample got slower')
    if (a.tokens > b.tokens) return fail('A sample used more tokens')
    if (a.cost! > b.cost!) return fail('A sample cost more')
    if (a.errors > b.errors) return fail('A sample had more errors')
    bt += b.ms
    at += a.ms
    bk += b.tokens
    ak += a.tokens
    bc += b.cost!
    ac += a.cost!
    be += b.errors
    ae += a.errors
    i += 1
  }
  if (![bt, at, bk, ak, bc, ac, be, ae].every(Number.isFinite))
    return fail('The totals are invalid')
  const better = (b: number, a: number) => b > 0 && a < b && a <= b * 0.95
  if (!requireGain || better(bt, at) || better(bk, ak) || better(bc, ac) || ae < be) {
    return {
      keep: true,
      reason:
        'The change is at least 5% better on time, tokens, or cost, or has fewer errors, with no sample getting worse',
    }
  }
  return fail(
    'The change is not at least 5% better on time, tokens, or cost and does not reduce errors',
  )
}
