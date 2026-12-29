# Coverage tensor recalibration: who can continue a study?

**28 December 2026.** Local changes on top of `3c78965e6de751c43a7d5c4166ab6ddcb1196a36`
(daji 3.10.6.a source line). The recorded installation remains **3.10.6**.
The new paths were exercised in a development Workbench, not that installation.

## Decision

Keep the 13 modules, 12 paradigms, all 81 required coordinates and the
`daji-3-10-automation` grade and release policies. The
[December 27 review](tensor-recalibration-20261227.md) is the comparison
point. Rebuilding the tensor on this working tree before adding the handoff
bindings reproduced its counts. No existing scenario changed disposition.

| Measure | Before | After |
| --- | ---: | ---: |
| Required coordinates at target | 49/81 | 49/81 |
| Required dimension grades at target | 193/220 | 193/220 |
| Scenarios met on the same 104-item list | 60/104 | 60/104 |
| Scenarios met on the current list | 60/104 | 63/108 |
| Open scenarios | 44 | 45 |
| Proven claims / registered claims | 524/538 | 527/541 |
| Gaps: grade only / scenario only / both | 3 / 20 / 9 | 3 / 20 / 9 |
| Open P0 / P1 coordinates | 25 / 7 | 25 / 7 |

The 45 open scenarios overlap the 32 open coordinates. The capped dimension
score (5,980/6,320) is neither code coverage nor a reliability percentage.
There were no structural gaps or missing dimensions. Release readiness is
**blocked**, including a separate P0 usability decision. GUI automation stays
at 11/13 named scenarios and 5/20 dimension grades; none of its four owners
meets every target. The trials below did not exercise Lese or a model.

[![Workbench and Headless SDK: three scenarios met, two open, two grades below target.](../docs/assets/screenshots/coverage-study-session.png)](../docs/assets/screenshots/coverage-study-session.png)

The Workbench / Headless SDK coordinate now has three met scenarios out of
five. Its contract and execution remain verified, not qualified. Its parity
grade meets target, but the independent cross-language policy test is still
open. One new installed requirement raises this P1 priority score from 785
to 885, still 27th. The global queue still starts with Solver validation,
Headless SDK parity and Workbench validation. See the [queue](../docs/weakness-roadmap.md#current-tensor-status).

**Next handoff check:** `workbench-installed-study-session`. Export a pause
from the installed editor and quit it. Advance the original job from the
public Rust SDK with separately configured access. Reopen the matching
installed editor, reject the old receipt without writing, check the new one,
then explicitly continue. Verify both inputs, ordered outcomes, saved results
and actual solver starts against controls. Do not infer installed remote
PostgreSQL takeover, cross-language policy parity or safety during a power
loss from that check.

## What was exercised

One Apple Silicon Mac, Chromium, an isolated SQLite Orchestra, and two real
local Rust Agent processes. The Rust caller ran separately. No model API,
installed app, external service, second computer or physical measurement was
involved. The three [scoped bindings](../config/architecture/module-function-coverage-evidence/study-handoff.json)
answer different questions. They are not three independent replications.

### Can the SDK submit a draft without the original editor?

[Callback receipt](../releases/usability-evidence/current/source-rust-callback-draft-return-20261228.json).
The browser exported an axial-bar input and closed the page. The Rust callback
yielded after acceptance and resumed observation of **one** job. A fresh page
rejected the wrong input and discarded a late display after cancellation. It
verified the saved input and result before showing the result. A two-step
imported read-only workflow retrieved the same record. Five job/result read
pairs, no Workbench job writes, one Agent start. The displacement was
1.028571 µm, stress 180 kPa and reaction −1,800 N. This is not a suspended
graph or proof that an in-memory callback survives process loss.

### Can two clients continue one graph?

[Execution receipt](../releases/usability-evidence/current/source-workbench-rust-study-session-20261228.json) ·
[Illustrated steps](../docs/tutorial-headless-rust.html#study-session) ·
[Wire contract](../schemas/study-session.schema.json).

| Graph | Requested stops | Actual cumulative counts | Completed / skipped / failed | Agent starts by segment | Continuous control |
| --- | --- | --- | --- | --- | --- |
| Heat to thermal stress | 2, 3, 8 | 2, 3, 8 | 8 / 0 / 0 | 1 + 0 + 1 | 2 |
| Load ramp | 5, 13, 27 | 6, 14, 27 | 18 / 9 / 0 | 2 + 2 + 0 | 4 |

Workbench started each graph from its builder, Rust advanced it, and a fresh
Workbench finished it after the test services restarted on the same database.
Every revision kept the same job, project, model-version field (null here),
graph, envelope and previous ordered node outcomes. The control used a separate
job. Only elapsed time was omitted from the node trace comparison. Branch
decisions, completed/skipped/failed lists, artifacts, both lineage maps and
solver start counts matched. A separate import of the unpinned tutorial ramp
also passed. It is not a third topology.

Reading the retained receipt: “except duration” applies only to the node
trace. The [comparison](../tests/integration/workbench-study-session-live.mjs)
checks branch decisions, artifacts and lineage separately for equality.
The original receipt and its recorded digest are unchanged.

The thermal bridge passed temperature changes of 80, 40, 0 and 0 K. The
`extract_summary.summary` readback showed 0.703547 mm and 30.290441 MPa.
The ramp's `thin.result` readback showed 0.190476 µm and 40 kPa. Parallel
pairs finished together; the last segment only resolved downstream and skipped
nodes. These comparisons check continuity against the same solver, not physical
accuracy against an independent reference.

### What if the receiver is stale or a reply is lost?

[Recovery receipt](../releases/usability-evidence/current/source-orchestra-study-session-reconciliation-20261228.json).
Both jobs completed on their first attempt across three accepted segments.
A second browser had reviewed revision 1 when Rust won revision 2. Its write
returned 409. Checking the original ID recovered the 14-node receipt without
another write. The SDK also refused stale receipts before advancing.

In a separate trial the browser driver discarded two replies **after** real
server acceptance (202). One start and one advance were observed. Each reload
recovered by ID, including on a receiving client that had not started the job.
The cancelled job stayed cancelled. A different job with no matching Agent
failed on `solve_heat`. Neither fault trial started a solver. No active
numerical process was interrupted.

## Check the recalibration

The script runner passed 471 tests, including the normally ignored local
benchmark-binary check. In the offline Chromium map, opening all 81 required
coordinates exposed 108 scenarios: 63 met and 45 open. Their dispositions
matched the generated JSON. The book, Hub reference and tutorials linked the
handoff instructions to the failure procedure without a network request.
These checks validate the reporting path, not additional study executions.

## Reproduce

Use a checkout with the changes, the normal frontend build in
`apps/frontend/out`, test-compiled Web dependencies, release CLI and runtime
binaries, and the browser used by the integration suite. Run from the root:

```sh
cargo build --locked --manifest-path sdks/rust/Cargo.toml --example controlled_study --example study_session
node tests/integration/workbench-study-transfer-live.mjs
node tests/integration/workbench-study-session-live.mjs
make check-module-function-coverage-tensor check-test-coverage-posture
```

The live tests choose isolated ports. They retain run-specific files under
`DEV_EVIDENCE_DIR` or `outputs/`. Compare `observed.json`, `summary.json`,
`race.json`, `faults.json`, the three receipts per graph, the verified job
and the uninterrupted control. IDs and envelope digests change on a new run.
Only compact, scoped observations are retained here. The offline checker
checks LF-normalized SHA-256 pins, owner, grade, scope and source assertions.
It does not rerun a browser, establish authorship or prove current installation
health.
