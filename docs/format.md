# Trace files

## Smallest useful example

Copy this into **Import trace → Paste JSON**. Time is in milliseconds from the start of this run.

```json
{
  "id": "demo",
  "name": "Retry a lookup",
  "spans": [
    { "id": "a", "name": "lookup", "kind": "tool", "start": 0, "end": 900, "status": "error", "error": "Timeout", "input": {"sku": "07"} },
    { "id": "b", "name": "lookup", "kind": "tool", "start": 1200, "end": 1700, "status": "ok", "retryOf": "a", "output": {"stock": 12} }
  ]
}
```

Each trace needs a nonempty string `id`, a `name` and a nonempty `spans` array. Give each span a unique string ID in that trace.

| Span field | Meaning |
| --- | --- |
| `id`, `name` | Identifier and human-readable label |
| `start`, `end` | Nonnegative numeric offsets in milliseconds, including fractions. End must be at or after start. |
| `kind` | `agent`, `llm`, `tool`, `retrieval` or `other` |
| `status` | `ok` or `error` |
| `parentId` | Optional parent span ID. Missing parents are treated as roots. Cycles are rejected. |
| `error` | Optional diagnostic text |
| `retryOf` | Optional ID of an earlier attempt in this trace |
| `input`, `output` | Optional JSON values |
| `tokens` | Optional integer usage for this span. The header sums reported counts. |
| `attributes` | Optional object containing custom fields |

The loader accepts a single envelope, an array of envelopes, or JSONL with a complete envelope per line. Repeated envelopes with a shared trace ID are merged. Identical normalized spans with the same ID and timestamps are counted once. Conflicts fail the import. A stream of individual log messages needs conversion first.

## OpenTelemetry

Use [OTLP JSON](https://opentelemetry.io/docs/specs/otlp/) with `resourceSpans[].scopeSpans[].spans[]`. The viewer groups spans by `traceId`, selects the first ordered span name as the title and subtracts the earliest start in nanoseconds before converting to milliseconds. Use strings for Unix nanoseconds to keep integer precision.

GenAI attributes such as `gen_ai.operation.name`, `gen_ai.tool.call.arguments`, `gen_ai.input.messages`, `gen_ai.output.messages` and usage counts inform the normalized view. Set the custom string attribute `retry_of` to a previous span ID for retry navigation.

The export uses the native schema above. Keep your original OTLP file for full resource and scope metadata, absolute timestamps, links and event history. Raw shows the normalized span. Binary protobuf, arbitrary framework logs and live collection endpoints are outside this release.

See [types](../src/types.ts), [parser](../src/parse.ts) and [example files](../public/examples).
