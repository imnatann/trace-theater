# Trace Theater

Compare two AI agent runs in your browser. See which calls got slower, where tokens went, what changed in cost and which errors disappeared. Replay either run without making another model call.

**[Compare two runs ↗](https://imnatann.github.io/trace-theater/#compare)** &nbsp; · &nbsp; [Replay a trace](https://imnatann.github.io/trace-theater/) &nbsp; · &nbsp; [Record a Python run](#record-a-python-run) &nbsp; · &nbsp; [Trace format](docs/format.md)

[![Trace Theater comparing a research agent before and after a change](docs/compare.png)](https://imnatann.github.io/trace-theater/#compare)

## Find the slower call in a faster run

The [v0.2 demo](https://imnatann.github.io/trace-theater/#compare) uses two synthetic market research runs. B finishes **4.40 seconds sooner**, uses **436 fewer tokens**, costs **25% less** and has **one fewer failed span**. Filter **Span changes → Slower**. Citation verification still takes 250 ms longer. Switch to **Errors** and open the fixed search to inspect both calls together.

1. Drop two files on the app or choose **Import trace**. The first run becomes A and the second becomes B. Swap sides to reverse the comparison. Each side also has its own import button.
2. Hover over the two waveforms to see the calls at the same elapsed time. Click a lane or a row to inspect the matching spans, then use **Replay** to follow either recording.
3. Open **Cost settings** to supply an optional blended USD rate per million tokens if a run lacks recorded costs. Partial measurements stay labeled. A dash means a comparison is unavailable.
4. **Share summary** previews aggregate Markdown for a pull request. Copy it or download it without including trace names, IDs, prompts, outputs or error messages.

See [how matching and cost accounting work](docs/format.md#comparing-two-runs). Try the [baseline JSON](public/examples/research.json) and [candidate JSON](public/examples/research-v2.json) locally.

[![Trace Theater showing a failed web search at 3.90 seconds, the retry, and the recorded input](docs/trace-theater.png)](https://imnatann.github.io/trace-theater/)

## Try the failure in 30 seconds

The sample research agent finishes its report even though a web search gets a 429. Open the [demo](https://imnatann.github.io/trace-theater/), press **E** and inspect the failed request. Select **View retry** to see the same query succeed after a 300 ms wait. Compare the two calls in the waterfall.

Use the trace title to switch to a failed checkout or a successful support run. All four examples are synthetic.

## Bring your own run

Drop a JSON or JSONL file anywhere in the app, or use **Import trace** to paste it. The viewer accepts [OpenTelemetry OTLP JSON](https://github.com/open-telemetry/opentelemetry-proto/blob/main/examples/trace.json) and [Trace Theater JSON](docs/format.md). Multiple runs appear under the trace title. Export downloads a normalized copy of the selected run.

- **Replay** at 0.5× to 4×, drag the playhead, or step through calls. The waveform is a stylized overview based on span timing and type. Read exact timings from the waterfall.
- **Search** by span name or filter by kind or error. Parent rows stay visible for context.
- **Inspect** recorded inputs, outputs, attributes and normalized JSON. Retry links use explicit IDs. Matching tool names alone do not imply a retry.

| Shortcut | Action |
| --- | --- |
| Space | Play or pause |
| ← / → | Step to the previous or next span |
| E | Cycle through errors |
| / | Search the waterfall |
| ? | Show shortcuts |

### Privacy and limits

Trace data stays in the browser tab. No account, model API, analytics or upload endpoint. Reloading clears imported data. Hosting still serves the app and examples. Use a local build for sensitive runs. Review traces before copying, exporting or sharing them. Inputs, outputs and exception messages can contain secrets.

This is a viewer for recorded spans. It never executes tool calls or contacts a model. Imports accumulate in the current tab until cleared. Each file or paste is limited to 10 MiB, 5,000 distinct spans and 64 levels of nesting. Large payload previews are truncated. Copying JSON includes the full recorded value.

## Record a Python run

Use Python 3.10+ with the standard library.

```sh
python examples/record.py > trace.json
```

Drop `trace.json` onto the viewer. The [recorder](examples/record.py) wraps synchronous calls with a context manager, captures elapsed time and exceptions, and connects retries to the previous attempt. Instrument your own function by adapting the example. Record token usage only on individual calls so the sum stays meaningful.

## Run locally

Use Node.js 24 and npm.

```sh
git clone https://github.com/imnatann/trace-theater.git
cd trace-theater
npm ci
npm run dev
```

To verify changes and run the browser suite:

```sh
npm run check
npx playwright install chromium
npm run e2e
python -m unittest discover examples
```

`npm run check` runs unit tests, type checking and the production build. The static site is in `dist/`. Serve it with `npm run preview`.

## Contributing

A useful bug report includes a tiny synthetic trace, expected behavior and browser version. For a new format, include a small fixture and a test covering the normalized timestamps and parent links in [the parser suite](tests/parse.test.ts). Keep real customer data out of issues and pull requests.

Built by [Natan](https://github.com/imnatann) with AI-assisted implementation and review. [MIT](LICENSE) · [Dependency notices](public/THIRD-PARTY.txt)
