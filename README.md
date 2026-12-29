# Trace Theater

**Let your coding agent fix its own workflow.** Trace Theater spots repeated work in OMP sessions, asks OMP to write a project instruction, and replays the edit to test it. If a run gets worse, the project keeps its previous instructions.

[**Explore the dashboard**](https://imnatann.github.io/trace-theater/) · [Download the local app](https://github.com/imnatann/trace-theater/releases/latest/download/trace-theater.mjs) · [Compare runs](https://imnatann.github.io/trace-theater/#compare) · [Trace format](docs/format.md)

[![Autopilot rejects a simulated fix that saved tokens but took longer](docs/autopilot.png)](https://imnatann.github.io/trace-theater/#experiments)

## Run Autopilot with OMP

[Try the simulation](https://imnatann.github.io/trace-theater/#experiments) to see how a win and a rollback look. The hosted demo uses synthetic measurements.

1. Install Node.js 22 or newer and sign in to [OMP](https://github.com/can1357/oh-my-pi). Download the local app above. In a trusted project, run `node trace-theater.mjs --repo .` and open the printed URL. Use the full path to the download if it's elsewhere.
2. Open **Agent fixes → Set up Autopilot**. Pick a previous OMP edit or watch the next one or three. Select **Replay selected edit** to check a saved task or **Start watching** to wait for a new one. Monitoring runs in the local server even if you close the tab. It stops taking tasks after one hour or the chosen number of attempts. Use **Stop watching** to end the watch or **Stop replay** to cancel an experiment.
3. For a first try, give OMP a short, single-message edit to an existing source file in the project root. Leave the result in place. The server scans every minute and waits for a minute of inactivity. A skipped session uses one attempt.
4. Return to **Agent fixes** to see the proposed instruction, measurements and decision. A winner replaces just the Autopilot block in `AGENTS.md`. Start a fresh OMP session to use it. **Remove instruction** deletes the current managed block. History resets on server restart, while a saved instruction stays in the project.

### Why is Autopilot waiting?

**Watching** means the server is looking for a new OMP edit. It starts no model calls until a matching task passes the file checks. **Session check** shows how many sessions were indexed and how many are new. Earlier sessions, subagent work and conversations with multiple prompts do not trigger the watch. **Check now** refreshes the index. It does not bypass the quiet period. Use **View session** to inspect a past failure or repeat while you wait.

**Working** means Autopilot has picked a task. Follow the highlighted step and replay count to see what it is checking. The final report explains why the instruction was kept, skipped or discarded.

![Autopilot waiting for a new edit in a sample project](docs/watching.jpg)

### What counts as a win?

OMP gets a summary of the original tool calls and writes a new instruction in its own words. It can decline. Trace Theater reconstructs the starting files from OMP's saved changes and replays the original prompt using an in-memory read/edit workspace. The model has up to three actions per run and never receives the reference output. The first pair runs current instructions first, then the proposed version. The second reverses the order.

- Every run must match the completed files byte for byte. A regression in time, tokens, reported cost or errors in either pair discards the candidate early. Across both pairs, at least one total must improve by 5% or errors must drop. All-zero pricing is labeled unpriced. Inconsistent cost coverage or a model switch invalidates the comparison.
- The candidate stays in memory until verification succeeds. A failed experiment leaves the previous instruction in place. The app rechecks the session, recorded edits and instructions before saving. It never commits anything.
- **Scope** is currently top-level OMP tasks with one short text prompt and one to four small, existing source or documentation files with saved starting snapshots. The session must have run at the selected project root and the completed edits must still be present. Replay cannot run shell commands, access other project files or run your test suite. A win measures that specific replay. It does not establish that the original change was correct or that every future task will improve.

### Data and cost

Autopilot starts off. Enabling it allows OMP to send activity summaries, the task, relative paths, starting file contents, replay actions and project instructions to your configured model provider. Only enable it for projects you can share with that provider. Checks for common secrets are incomplete. Each attempt can start up to 13 OMP turns plus provider retries. Each invocation requests a $0.25 OMP spending limit, which depends on available pricing and can be exceeded by in-flight requests.

## Review a guided fix instead

A harness is the app running your coding agent. Trace Theater can use your signed-in [OMP](https://github.com/can1357/oh-my-pi) CLI to analyze a run. It can update the instructions that OMP, Codex CLI or Claude Code reads on the next task. No hand editing is required.

1. Use Node.js 22 or newer and a current OMP CLI on your PATH. [Download the local app](https://github.com/imnatann/trace-theater/releases/latest/download/trace-theater.mjs). In a trusted project folder, run `node trace-theater.mjs --repo .` and open the local URL it prints. Use the full path to the download if it's elsewhere.
2. Open **Review agent fix**. Check the evidence, the target filename and the possible instruction. **Analyze & apply with OMP** starts one model request workflow. OMP may decline when the evidence is weak.
3. If OMP selects an instruction, Trace Theater adds just that marked block to the chosen project's `AGENTS.md` (OMP and Codex) or `CLAUDE.md` (Claude Code). The file is created if missing. Existing instructions stay in place. **Agent fixes → Undo** removes the unchanged block, even after a restart.
4. Start a new session on the same task. **Agent fixes** watches for the next matching run while this tab is open. Confirm both runs produced the right result before keeping the fix. Guided fixes leave the rerun to you.

Guided fixes use OMP to analyze all three sources. Add `--omp --claude --codex` to index all three. The local CLI was tested with OMP 19.8.6. Only use a trusted local installation. OMP runs with tools, context files, skills, rules and session saving disabled. For guided fixes, Trace Theater sends counts, timing, tool categories and repeat/error flags to the configured model. It excludes chat, tool arguments, raw names, paths and project file contents from the analysis prompt. The configured provider can charge for this request. Model explanations are displayed only. Guided fixes can only write listed rules. No commits, global configuration changes or changes to imported traces.

![Review the three test calls and the proposed instruction](docs/agent-fix.png)

## Browse sessions without enabling fixes

Download [trace-theater.mjs](https://github.com/imnatann/trace-theater/releases/latest/download/trace-theater.mjs) and run it with Node.js 22 or newer. It includes the interface, server and fonts. Open the loopback URL printed in the terminal.

```sh
node trace-theater.mjs
```

The default indexes **OMP** (oh-my-pi) across working directories and checks for changes every minute. No project installation or manual export. Stop with Ctrl+C. The [hosted demo](https://imnatann.github.io/trace-theater/) uses fictional sessions. It cannot read your local history.

| Goal | Command |
| --- | --- |
| Only sessions recorded under the current folder | `node trace-theater.mjs --repo .` |
| Include Claude Code and Codex CLI | `node trace-theater.mjs --omp --claude --codex` |
| Track another harness writing trace files | `node trace-theater.mjs --traces ./runs` |
| Combine OMP with a trace directory on a fixed port | `node trace-theater.mjs --omp --traces ./runs --port 4387` |

## Explore activity

[![Interactive activity dashboard showing synthetic sessions, token usage and model breakdown](docs/overview.png)](https://imnatann.github.io/trace-theater/)

In [Overview](https://imnatann.github.io/trace-theater/), select a metric under the chart to change the waveform. The large number shows the peak day until you hover or use the arrow keys. The numbers below cover the whole period. Switch to **Bars** to see individual days without a connecting curve.

Select a day to filter the results beneath the graph. Open [Tool calls](https://imnatann.github.io/trace-theater/#tools) to search tools, isolate errors or repeats, and sort by time. Solid bars show measured time and stripes show inferred time. Use **Ctrl+K** or **Cmd+K** to find pages and sessions without searching chat text.

[![Tool activity waveform and sortable breakdown](docs/tool-calls.png)](https://imnatann.github.io/trace-theater/#tools)

## Compare changes yourself

Open **Sessions**, choose a run and select **Set baseline** to watch for the next run in the same project and agent app. You can also select two sessions directly. The comparison shows elapsed time, tokens, cost and errors. A repeat means the tool received the same inputs again. The underlying files might have changed.

The baseline lives in the tab and clears on reload. Matching uses the project name, agent app and parent status. Check the task and output because another task may match. Reopen a session to refresh its event list.

## Connect another harness

Point `--traces DIR` at a dedicated directory containing [native JSON, JSONL or OpenTelemetry JSON](docs/format.md). Have your recorder write a uniquely named file per run. Set `harness` and `repo` on the root span’s attributes for grouping. A minimal native file looks like this.

```json
{"id":"run-42","name":"search","spans":[
  {"id":"a","kind":"agent","name":"pipeline","start":0,"end":710,"status":"ok","attributes":{"harness":"my-runner","repo":"catalog"}},
  {"id":"b","parentId":"a","kind":"tool","name":"lookup","start":0,"end":110,"status":"ok"},
  {"id":"c","parentId":"a","kind":"llm","name":"draft","start":110,"end":710,"status":"ok","tokens":980,"attributes":{"model":"local-model","tokens.input":880,"tokens.output":100}}
]}
```

The watched directory uses file modification time for the run date and leaf spans for activity. Use **Import trace** to inspect the original hierarchy and payloads in Replay or Compare. To support a new session log directly, map its events to [Recording](src/studio/data.ts) and register the reader in [library.ts](src/local/library.ts) and [server.ts](src/local/server.ts). See [OMP](src/local/omp.ts) and the [adapter tests](tests/adapters.test.ts).

### How to read the numbers

- **Active time** merges overlapping timed operations within each session. Summing sessions counts parallel agents separately. Tool time adds durations across calls. A tilde marks inferred timing. Missing durations contribute no time. Replay and Compare use elapsed time, including idle gaps.
- **Tokens** include cache reads and writes. Fresh volume is the total less known cache traffic. Background usage is a subset of the total. Missing cache breakdowns can overstate fresh volume. OMP zero-dollar placeholders are treated as unknown. A token count alone cannot tell you the bill.
- **Repeats** match a tool and arguments within a session. Polling and checking a file after an edit can both be useful. A failure means the log marked an error. Findings are leads to inspect.
- **Coverage** depends on the log version. OMP reads `~/.omp/agent/sessions`, Claude Code reads `~/.claude/projects`, and Codex CLI reads `~/.codex/sessions`. The latter two adapters are experimental and tested with fixtures. Source flags replace the default. `--repo` filters recorded working directories, while explicit trace directories are independent. Folders with the same final name share a label. Files over 96 MiB, symlinks, empty sessions and unrecognized files are skipped.
- **Privacy**. The local server listens on 127.0.0.1. Anyone with access to the loopback app on the same machine can view the selected data. Run it on a trusted computer and keep the port private. The dashboard fetches chat snippets when you select **Show chat text**. They can contain sensitive information. Autopilot sends task data to your model as described above. Trace viewer exports from indexed sessions omit chat, tool arguments, tool outputs and thinking. Metadata such as names and IDs can still identify a project.

## Find the slower call in a faster run

The [v0.2 demo](https://imnatann.github.io/trace-theater/#compare) uses two synthetic market research runs. B finishes **4.40 seconds sooner**, uses **436 fewer tokens**, costs **25% less** and has **one fewer failed span**. Filter **Span changes → Slower**. Citation verification still takes 250 ms longer. Switch to **Errors** and open the fixed search to inspect both calls together.

1. Drop two files on the app or choose **Import trace**. The first run becomes A and the second becomes B. Swap sides to reverse the comparison. Each side also has its own import button.
2. Hover over the two waveforms to see the calls at the same elapsed time. Click a lane or a row to inspect the matching spans, then use **Replay** to follow either recording.
3. Open **Cost settings** to supply an optional blended USD rate per million tokens if a run lacks recorded costs. Partial measurements stay labeled. A dash means a comparison is unavailable.
4. **Share summary** previews aggregate Markdown for a pull request. Copy it or download it without including trace names, IDs, prompts, outputs or error messages.

See [how matching and cost accounting work](docs/format.md#comparing-two-runs). Try the [baseline JSON](public/examples/research.json) and [candidate JSON](public/examples/research-v2.json) locally.

[![Trace Theater showing a failed web search at 3.90 seconds, the retry, and the recorded input](docs/trace-theater.png)](https://imnatann.github.io/trace-theater/#replay)

## Try the failure in 30 seconds

The sample research agent finishes its report even though a web search gets a 429. Open the [demo](https://imnatann.github.io/trace-theater/#replay), press **E** and inspect the failed request. Select **View retry** to see the same query succeed after a 300 ms wait. Compare the two calls in the waterfall.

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

Manually imported traces stay in the browser tab. The local app also keeps an in-memory index of the selected sources. Browsing requires no model account. Only a requested local agent analysis uses your configured OMP model. Anyone with access to a project-enabled local server can invoke fixes, so keep it private. Reloading clears imported data. Hosting still serves the app and examples. Use a local build for sensitive runs. Review traces before copying, exporting or sharing them. Inputs, outputs and exception messages can contain secrets.

Replay and Compare read recorded spans without executing tool calls or contacting a model. Imports accumulate in the current tab until cleared. Each file or paste is limited to 10 MiB, 5,000 distinct spans and 64 levels of nesting. Large payload previews are truncated. Copying JSON includes the full recorded value.

## Record a Python run

Use Python 3.10+ with the standard library.

```sh
python examples/record.py > trace.json
```

Drop `trace.json` onto the viewer. The [recorder](examples/record.py) wraps synchronous calls with a context manager, captures elapsed time and exceptions, and connects retries to the previous attempt. Instrument your own function by adapting the example. Record token usage only on individual calls so the sum stays meaningful.

## Build from source

Use Node.js 24 and npm.

```sh
git clone https://github.com/imnatann/trace-theater.git
cd trace-theater
npm ci
npm run local
```

`npm run local` builds and launches the OMP index. Use `npm run dev` for the synthetic dashboard with hot reload. To run tests, use the commands below.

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
