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
| `tokensPartial` | Set to true when the token count covers only part of the call. |
| `costUsd` | Optional nonnegative cost in US dollars, including zero. |
| `attributes` | Optional object containing custom fields |

The loader accepts a single envelope, an array of envelopes, or JSONL with a complete envelope per line. Repeated envelopes with a shared trace ID are merged. Identical normalized spans with the same ID and timestamps are counted once. Conflicts fail the import. A stream of individual log messages needs conversion first.

## OpenTelemetry

Use [OTLP JSON](https://opentelemetry.io/docs/specs/otlp/) with `resourceSpans[].scopeSpans[].spans[]`. The viewer groups spans by `traceId`, selects the first ordered span name as the title and subtracts the earliest start in nanoseconds before converting to milliseconds. Use strings for Unix nanoseconds to keep integer precision.

GenAI attributes such as `gen_ai.operation.name`, `gen_ai.tool.call.arguments`, `gen_ai.input.messages`, `gen_ai.output.messages` and usage counts inform the normalized view. Set the custom string attribute `retry_of` to a previous span ID for retry navigation.

The export uses the native schema above. Keep your original OTLP file for full resource and scope metadata, absolute timestamps, links and event history. Raw shows the normalized span. Binary protobuf, arbitrary framework logs and live collection endpoints are outside this release.

See [types](../src/types.ts), [parser](../src/parse.ts) and [example files](../public/examples).

## Comparing two runs

**A** is the baseline. **B** is the candidate. Changes are B minus A. Percent changes divide by A and are omitted when A is zero. Separate files may reuse the same trace ID. Within one file, repeated IDs represent fragments of a single trace. For two multi-run files the first trace in each fills its own side. Other runs remain selectable.

- **Elapsed time** runs from the trace origin to the last span end. Summing overlapping span lengths would count parallel work twice.
- **Errors** count spans marked as errors, including a failed attempt followed by a successful retry. A removed call is distinct from a fixed error.
- **Matching** starts from the root. A lone root agent on each side is paired even if renamed. Under matched parents, calls match by kind, exact name, retry flag and occurrence in order. Renamed or moved children can appear as removed and added. Reordering several identically named calls can pair different inputs. Check the paired inspectors before drawing conclusions.
- **Timeline** heights are stylized. Both lanes share an elapsed-time scale. Use arrow keys to move in time and switch lanes, then Enter to inspect. The row table shows measured durations.

### Token and cost coverage

Native traces can specify authoritative totals as top-level `tokens` and `costUsd`. Otherwise the viewer sums recorded per-span values independently. It accepts span `costUsd` or the attributes `gen_ai.usage.cost_usd`, `llm.cost.total` and `cost_usd`. Attribute amounts tagged with a non-USD currency are skipped. No currency conversion is performed.

If both a parent and its descendants report the same metric, the parent amount is skipped and the result is flagged partial. Missing values on LLM calls or a one-sided OTLP input/output token count also flag partial coverage. No readings means unknown. Partial or missing readings never produce a savings figure. A recorded zero is valid.

**Cost settings** applies a user-entered blended rate only when there is no recorded cost and a complete token total. The estimate is total tokens × rate / 1,000,000. It is a run-level approximation, excludes unreported charges, stays with its run when swapped and is never written into trace exports. Row deltas require measurements on both sides.
