import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseTraces } from '../src/parse.ts'

const span = (extra: Record<string, unknown> = {}) => ({
  id: 's1',
  name: 's',
  kind: 'llm',
  start: 0,
  end: 10,
  status: 'ok',
  ...extra,
})

const otlp = (attrs: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  resourceSpans: [
    {
      scopeSpans: [
        {
          spans: [
            {
              traceId: 't1',
              spanId: 's1',
              name: 'llm',
              startTimeUnixNano: '1000000000',
              endTimeUnixNano: '2000000000',
              attributes: Object.entries(attrs).map(([key, value]) => ({ key, value })),
              ...extra,
            },
          ],
        },
      ],
    },
  ],
})

test('roundtrips native trace/span cost and tokens, preserving zero', () => {
  const input = {
    id: 't1',
    name: 'costs',
    tokens: 0,
    costUsd: 0,
    spans: [
      span({ id: 'a', tokens: 0, costUsd: 0 }),
      span({ id: 'b', parentId: 'a', tokens: 7, costUsd: '0.0125', tokensPartial: false }),
      span({ id: 'c', parentId: 'a', costUsd: '0', tokensPartial: true }),
    ],
  }
  const [trace] = parseTraces(JSON.stringify(input))
  assert.ok(Object.hasOwn(trace, 'tokens'))
  assert.ok(Object.hasOwn(trace, 'costUsd'))
  assert.equal(trace.tokens, 0)
  assert.equal(trace.costUsd, 0)

  const [a, b, c] = trace.spans
  assert.ok(Object.hasOwn(a, 'costUsd'))
  assert.equal(a.costUsd, 0)
  assert.equal(a.tokens, 0)
  assert.equal(b.costUsd, 0.0125)
  assert.equal(b.tokensPartial, false)
  assert.ok(Object.hasOwn(b, 'tokensPartial'))
  assert.equal(c.costUsd, 0)
  assert.equal(c.tokensPartial, true)
})

test('validates cost values and native top-level totals', () => {
  for (const costUsd of [-1, 'abc', '', '   ', true, false, 'Infinity', '0x10', {}, []]) {
    assert.throws(
      () => parseTraces(JSON.stringify({ id: 't', name: 'n', spans: [span({ costUsd })] })),
      `span costUsd ${JSON.stringify(costUsd)}`,
    )
    assert.throws(
      () => parseTraces(JSON.stringify({ id: 't', name: 'n', costUsd, spans: [span()] })),
      `trace costUsd ${JSON.stringify(costUsd)}`,
    )
  }
  assert.throws(() =>
    parseTraces(
      '{"id":"t","name":"n","costUsd":1e999,"spans":[{"id":"s","name":"s","kind":"llm","start":0,"end":1,"status":"ok"}]}',
    ),
  )
  assert.throws(() =>
    parseTraces(JSON.stringify({ id: 't', name: 'n', tokens: -1, spans: [span()] })),
  )
  assert.throws(() =>
    parseTraces(JSON.stringify({ id: 't', name: 'n', tokens: '1.5', spans: [span()] })),
  )
  assert.throws(() =>
    parseTraces(JSON.stringify({ id: 't', name: 'n', spans: [span({ tokensPartial: 'yes' })] })),
  )
})

test('uses explicit costUsd before attributes and supports attribute aliases', () => {
  const explicit = parseTraces(
    JSON.stringify({
      id: 't',
      name: 'n',
      spans: [
        span({
          costUsd: 0.5,
          attributes: { 'gen_ai.usage.cost_usd': 9, 'llm.cost.total': 8, cost_usd: 7 },
        }),
      ],
    }),
  )[0].spans[0]
  assert.equal(explicit.costUsd, 0.5)

  for (const [attributes, expected] of [
    [{ 'gen_ai.usage.cost_usd': '0.01' }, 0.01],
    [{ 'gen_ai.usage.cost_usd': 0, 'llm.cost.total': 2 }, 0],
    [{ 'llm.cost.total': '0.02', cost_usd: 3 }, 0.02],
    [{ cost_usd: 4 }, 4],
  ] as const) {
    const [trace] = parseTraces(
      JSON.stringify({ id: 't', name: 'n', spans: [span({ attributes })] }),
    )
    assert.equal(trace.spans[0].costUsd, expected)
  }

  const otlpDouble = parseTraces(
    JSON.stringify(otlp({ 'gen_ai.usage.cost_usd': { doubleValue: 0.25 } })),
  )[0].spans[0]
  assert.equal(otlpDouble.costUsd, 0.25)

  const otlpString = parseTraces(
    JSON.stringify(
      otlp({
        'llm.cost.total': { stringValue: '0.005' },
        'llm.cost.currency': { stringValue: 'USD' },
      }),
    ),
  )[0].spans[0]
  assert.equal(otlpString.costUsd, 0.005)

  const otlpZero = parseTraces(JSON.stringify(otlp({ cost_usd: { intValue: '0' } })))[0].spans[0]
  assert.ok(Object.hasOwn(otlpZero, 'costUsd'))
  assert.equal(otlpZero.costUsd, 0)

  const otlpExplicit = parseTraces(
    JSON.stringify(otlp({ cost_usd: { doubleValue: 9 } }, { costUsd: 0.1 })),
  )[0].spans[0]
  assert.equal(otlpExplicit.costUsd, 0.1)
})

test('skips cost attributes when cost currency is not USD', () => {
  const eur = parseTraces(
    JSON.stringify(
      otlp({
        'llm.cost.total': { doubleValue: 5 },
        'llm.cost.currency': { stringValue: 'EUR' },
      }),
    ),
  )[0].spans[0]
  assert.equal(eur.costUsd, undefined)

  const gbp = parseTraces(
    JSON.stringify(
      otlp({
        'gen_ai.usage.cost_usd': { doubleValue: 5 },
        'gen_ai.usage.cost_currency': { stringValue: 'GBP' },
      }),
    ),
  )[0].spans[0]
  assert.equal(gbp.costUsd, undefined)

  const native = parseTraces(
    JSON.stringify({
      id: 't',
      name: 'n',
      spans: [span({ attributes: { cost_usd: 5, 'cost.currency': 'CAD' } })],
    }),
  )[0].spans[0]
  assert.equal(native.costUsd, undefined)

  const explicit = parseTraces(
    JSON.stringify({
      id: 't',
      name: 'n',
      spans: [span({ costUsd: 0.5, attributes: { cost_usd: 5, 'cost.currency': 'EUR' } })],
    }),
  )[0].spans[0]
  assert.equal(explicit.costUsd, 0.5)
})

test('marks OTLP token counts partial when only input or output is supplied', () => {
  const parse = (attributes: Record<string, unknown>) =>
    parseTraces(JSON.stringify(otlp(attributes)))[0].spans[0]

  const inputOnly = parse({ 'gen_ai.usage.input_tokens': { intValue: '10' } })
  assert.equal(inputOnly.tokens, 10)
  assert.equal(inputOnly.tokensPartial, true)

  const outputOnly = parse({ 'gen_ai.usage.output_tokens': { intValue: '5' } })
  assert.equal(outputOnly.tokens, 5)
  assert.equal(outputOnly.tokensPartial, true)

  const both = parse({
    'gen_ai.usage.input_tokens': { intValue: '10' },
    'gen_ai.usage.output_tokens': { intValue: '5' },
  })
  assert.equal(both.tokens, 15)
  assert.equal(both.tokensPartial, undefined)
  assert.ok(!Object.hasOwn(both, 'tokensPartial'))

  const total = parse({
    'gen_ai.usage.total_tokens': { intValue: '99' },
    'gen_ai.usage.input_tokens': { intValue: '10' },
  })
  assert.equal(total.tokens, 99)
  assert.ok(!Object.hasOwn(total, 'tokensPartial'))
})

test('rejects conflicting native totals across JSONL fragments', () => {
  const line = (extra: Record<string, unknown>) =>
    JSON.stringify({ id: 't1', name: 'n', spans: [span()], ...extra })

  assert.throws(() => parseTraces([line({ tokens: 10 }), line({ tokens: 20 })].join('\n')))
  assert.throws(() => parseTraces([line({ costUsd: 0.1 }), line({ costUsd: 0.2 })].join('\n')))

  const merged = parseTraces([line({}), line({ tokens: 0, costUsd: 0 })].join('\n'))
  assert.equal(merged[0].tokens, 0)
  assert.equal(merged[0].costUsd, 0)

  const same = parseTraces(
    [line({ tokens: 10, costUsd: 0.5 }), line({ tokens: 10, costUsd: 0.5 })].join('\n'),
  )
  assert.equal(same[0].tokens, 10)
  assert.equal(same[0].costUsd, 0.5)
})
