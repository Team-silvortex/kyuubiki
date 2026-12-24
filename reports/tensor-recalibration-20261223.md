# Daji tensor calibration: programmable GUI and execution boundaries

2026-12-23, daji 3.10.3, working tree based on `81b0a622`. Profile
`daji-3-10-automation`, target `daji 3.10.x`. This is a development
checkpoint, not an installed build, a signed release or a change to the
advisory gate. Before and after refer to the same working tree, not two
consecutive releases.

**Later evidence:** [P0 follow-up runs](coverage-p0-3103-20261223.md) track the live SDK rerun, installed trials and remaining limits separately. The numbers below describe the recalibration baseline.

## Scope

A visible control, a programmed GUI operation and a headless API call are
different capabilities. The new `gui_automation` column follows the owners of
the grant (Hub), scoped transport (desktop shared), read-only inspection
(Installer) and editable project (Workbench). Lese is the program and
transport contract, not a fifth host. Neither the model nor a provider gets
an extra route around the active visit. PWDT recipe checks are editor-local.

## Read the map

Run `make check-module-function-coverage-tensor` and open
`tmp/module-function-coverage-tensor.html` locally. Select a required cell
to see its grade, each acceptance condition and the evidence behind it.
`G` means insufficient grade, `S` a missing scenario and `G+S` both.
Dots are not required and never contribute to the denominator.
The offline view uses the same JSON decision as the text report. In browser
checks all 81 cell links and all 100 scenario descriptions agreed with that
JSON. Keyboard selection and return were exercised at widths from 320 to
1512 pixels.

![December 23 coverage matrix showing Workbench validation and its four open scenarios](../docs/assets/screenshots/coverage-tensor-20261223.png)

## Same-tree delta

| Measure | Before | Recalibrated |
| --- | ---: | ---: |
| Modules / paradigms | 13 / 11 | 13 / 12 |
| Required coordinates meeting every target | 47/77 (61.0%) | 44/81 (54.3%) |
| Structural gaps / required dimensions missing | 0 / 2 | 0 / 0 |
| P0 coordinates met / open | 31 / 24 | 29 / 30 |
| P1 coordinates met / open | 16 / 6 | 15 / 7 |
| Named scenarios met / required | 34/82 | 43/100 |
| Evidence shards / claims | 143 / 505 | 145 / 513 |
| Proven / partial / open claims | 491 / 13 / 1 | 499 / 13 / 1 |
| Dimension score capped at target | 5640/6000 (94.0%) | 5960/6320 (94.3%) |

All 77 prior targets and all 82 prior scenario outcomes survived. The four new
P0 coordinates are verified, not qualified. Three existing coordinates now
require evidence previously missing from the contract: installed Hub credential
lifecycle, current SDK execution and current 1M coverage. These three already
meet their dimension grades. The two previously thin coordinates gained direct
evidence, not a grade waiver. The lower target rate reflects stricter scope,
not seven new product failures.

There are 37 coordinate gaps: 24 scope only, 12 both grade and scope, one
grade only (`runtime-protocol/solver_execution`). The 57 open scenarios overlap
those gaps. One additional external P0 [usability decision](../config/architecture/usability-release-gate.json)
is false. Readiness is **blocked**. Grade points do not measure scenario
completion, model autonomy, test coverage, numerical accuracy or reliability.

| Paradigm | Required targets met | Named scenarios met | Scope-only gaps |
| --- | ---: | ---: | ---: |
| `benchmark` | 4/7 | 1/5 | 2 |
| `deployment_update` | 1/4 | 1/7 | 3 |
| `gui_automation` | 0/4 | 6/10 | 0 |
| `persistence_provenance` | 7/10 | 4/8 | 3 |
| `product_surface` | 1/4 | 3/6 | 0 |
| `runtime_api` | 6/9 | 2/6 | 3 |
| `sdk_headless` | 0/2 | 4/9 | 0 |
| `sdk_operator` | 2/6 | 1/8 | 3 |
| `security` | 10/13 | 1/4 | 3 |
| `solver_execution` | 1/4 | 2/6 | 2 |
| `validation` | 7/12 | 18/29 | 4 |
| `workflow_composition` | 5/6 | 0/2 | 1 |

The [new axis](../config/architecture/module-function-coverage-evidence/gui-automation.json)
requires execution, contract, UX closure, security and recovery. Its priority
weight is 70, the same as workflow composition. Existing weights, criticality
and targets were not changed. The optional verification row only registers
test sources; its structural OK does not count toward the four owners.

## What actually ran

**Fresh checks for the [two old gaps](../config/architecture/module-function-coverage-evidence/cross-surface-qualification.json).**
The [protocol tests](../workers/rust/crates/protocol/src/tests/operator_task_ir.rs)
passed 23/23. Packaged solver Task IR accepts coherent central and offline
authority, rejects inconsistent package identity and does not let a digest
alone prove authority. This closes dimension presence for
`runtime-protocol/sdk_operator/security`, not package installation or host
isolation.

The [two-Agent harness](../workers/rust/crates/cli/tests/support/headless_parallel_solves.rs)
ran the normally ignored [portable gate](../apps/frontend/test/workflow/workbench-workflow-subgraph-trial.test.ts)
once, with the [public Rust SDK example](../sdks/rust/examples/workflow_gate.rs)
built separately. Workbench gate code and Rust ran independently on the same
host. Both Agents received tasks; the test required 36 distinct receipts and
equal reports after removing IDs. The blocked suite returned two passing and
four blocked rows, including a stress change from 64000 to 128000. A separate
passing suite succeeded; the SDK rejected an invalid tolerance as indeterminate.
These are not 36 successful designs. This repairs
`workbench-shell/sdk_headless/execution`, not installed WebView parity.

**Retained GUI runs, not new cloud calls.** The pinned Lese 0.5.1 checkout
(`4b6811bfbfe26633be40aa3574d4f8f59c853f05`) passed 30 focused checks,
including 19 registered controls exercised in 39 visits with dispatch isolated.
This is not the total number of supported GUI operations. The native
[Mac trial](../tests/integration/hub-lese-macos.mjs) used separate Hub,
Installer and Workbench processes and synthetic model replies. It preceded
final UI and protocol-option changes and is not a fresh packaged re-run.

- `--fixture-stand-four-bind`: 10 fixture responses, 9 bound scripts, 12
  distinct completed jobs (6 per local Rust Agent). Three designs, four
  loads. The [readback](../tests/integration/hub-lese-stand-receipts.shared.mjs)
  joins saved inputs and results, not just completion counts. At the fourth
  load [90, 75, -180] N, design 1 passes the 0.045 mm limit but fails the
  9 MPa limit (9.701 MPa). Only design 3 passes all cases: 32 cm³, 0.02131 mm
  and 4.850 MPa. The [independent check](../tests/integration/workbench-stand-check.shared.mjs)
  reports maximum differences of 4.86e-17 mm, 7.11e-15 MPa and 5.20e-18 J.
  This is synthetic structural verification, not experimental validation.
- `--fixture-stand-four-take-bind`: separate run, four committed jobs,
  handback while response nine was pending. The client cancelled and the
  before/after digests matched. No inference about pending writes or a crash.
- Hub provider selection and revision binding used an **isolated** store.
  Native key storage and real cloud access are not inferred from those tests.

[View the editor and trial instructions](../docs/tutorial-pwdt-automation.html#hub-lese-mission).
The following fingerprints were rechecked locally. Output directories are
ignored, not required inputs to the checker or a distribution of trial data.

| Local file under `outputs/` | SHA-256 |
| --- | --- |
| `hub-lese-mnh3ag/trial.json` | `bcb119d45af61db13004b4625db6ba2104aa827d4ec7627b9626b4690e838b97` |
| `hub-lese-mnh3ag/receipts.json` | `a9a6549ff1f579aa957359e121ce965611f855b953b058ad678f4ec9cdfaf434` |
| `hub-lese-mnh3ag/stand-study.html` | `65d97da0a5881847ea24d4ba0cdbc0abe1a0c60853926a03f8b9782d3a9dd7e1` |
| `hub-lese-mnh3ag/independent.json` | `5b3844fa135fa45029c4c2699979a9de1011eef36b9b5fddede4fb2b03c9f555` |
| `hub-lese-46vBWD/receipts.json` | `e80a32718a79c2ffeef664be89d62017f716b3b64ceb54d31f94169fc37b344e` |

## Release evidence and drift

**Six-case handoff.** The older desktop report covered 49 of the current
52 files. It omitted Agent API security, model connection and archive
reopen. The first fresh suite exited zero but had one skip: without an
external path, the Hub archive comparison did not run (736/737). That
report failed qualification. The default test now reads the pinned
[solver files](../evidence/lab-cantilever/cantilever-cross-host-20261127/beam-cross-host-evidence.tar.gz)
and [Workbench export](../evidence/lab-cantilever/cantilever-cross-host-20261127/cantilever-linux-review.kyuubiki)
independently. The solver manifest and each input and result have their own
digest. The UI must preserve case and job identity, input data, units,
nodal displacements and results without writes. The suite now requires
an actual TAP pass for `workbench-sealed-archive-reopen`.

The [new desktop report](../releases/usability-evidence/current/desktop-ui-validation.json)
passed 737/737 tests on macOS arm64 in 1232.401 s, with no failures,
cancellations, skips or TODOs. All 25 required TAP assertions were present.
The action sweep inspected 43 Hub, 54 Installer and 7 Workbench actions.
Seven Installer actions were blocked by preconditions, not executed successes.
The retained report matched the original run byte for byte (SHA-256
`8098a435ac4cf575f12a125f82736575d5033c89a6900c9c7cec22878cf7965e`).
All 15 offline report probes passed, including 14 unchanged 2.x reports.
The eight usability journeys were checked as a plan only, not newly executed.

The standalone comparison passed. The three retained pilot evidence groups
passed 6, 10 and 5 tests. The explicit-path rehearsal passed all five browser
tests, including the SDK review. A separate Hub Lese run passed 17 tests
against the same sealed project ID `pilot-beam-1795778445877596000`.
Hub inspected the package using the real project CLI; catalog and launch
were isolated. Workbench opened the file in its own test, not a live OS
handoff. The Unix launcher used to resolve relative paths differently when
Cargo rebuilt the runner. Both a rebuild and direct launch returned the same
six jobs and six results after preserving the caller's directory.

The external [usability gate](../config/architecture/usability-release-gate.json)
still read `daji 3.7.x`. Both the baseline and target now track
`daji 3.10.x`. Rechecking a retained report validates its declared scope;
it does not move its run date, build or tested platform. Neither a passing
report from an older line nor a green structural check grants release
permission. The five open subtiers are Windows desktop installation,
installed recovery on macOS and Windows, Windows remote execution and
Windows desktop-set rollback.

The [Orchestra takeover check](../config/architecture/orchestra-long-workflow-takeover-operational-qualification.json)
had been looking for a direct envelope claim in the coordinator. It now
checks both calls through the dispatch guard, checkpoint validation and
durable claim storage. The original remote PostgreSQL report is historical.
Here, six local recovery suites ran against temporary SQLite (63 passed,
one JSON-only case skipped). That case passed separately with the memory
backend and temporary JSON files: a failed write must not change the saved
bytes or finish the recovery scan. The Rust script runner passed 435 tests.
The desktop registration check now compares all 52 source entries and 25
required labels against the validation contract, without treating registration
as execution. Duplicate paths within one evidence entry are rejected.

**Fresh API and benchmark cross-checks.** The [protocol run](../releases/usability-evidence/current/protocol-runtime-api-verification.json)
passed 146 tests including all 35 required names, with 68 distinct advertised
RPC methods and 68 round trips. The [Orchestra run](../releases/usability-evidence/current/orchestra-benchmark-qualification.json)
passed three rounds of the large-graph benchmark (nine cases at 256, 512 and
1024 pass-through nodes, stable semantics, max observed 71 ms). These are
macOS arm64 tests with simulated Agent sessions in the graph benchmark,
not distributed performance claims.

The fresh Headless report `tmp/headless-tensor-20261223.json` failed the
zero-skips rule: Python 100, Elixir 91, Rust 467 passed, zero failures but
63 Rust skips. All 14 parity cases passed. That is **not** a new all-language
qualification. The [271-test report](../releases/usability-evidence/2.15.0/headless-runtime-api-verification.json)
is retained for historical checks only. The local failure report SHA-256 is
`d6502fb55891d7206656a03793cdf99b42b4d4d32017164a258f7687e417a275`.

**Separate SDK follow-up, not a replacement receipt.** Matching test names
against the original ignored entries showed 51/51 native Agent recovery
cases passed in the dedicated loopback run. A further 4/4 isolated
cantilever journal replay and sensitivity tests passed in 130.28 s.
That leaves eight unexecuted entries: the same four checks in the thermal
reference and research binaries. Two require an explicitly enabled live
stack and six require selected retained research results. No user data
was selected. Do not add these counts to the 658 or report 100% acceptance.

The [retained scale report](../releases/usability-evidence/2.15.0/benchmark-qualification.json)
has 39 unique 1M cases across six matrices; all 39 met the node threshold.
The [current manifest](../config/benchmark-profile-coverage.json) has 40.
The missing pair is `extended-physics/electric-conduction-plane-quad-1m`.
The current-source fingerprint also differs. A new report must satisfy both
checks. The self-test exercises missing, duplicate and subscale cases and is
not a 1M solve. No remote benchmark was launched.

## What to test next

The release-weighted queue is not an estimate of engineering effort.
Its first five coordinates, using the configured P0 offset, are
`workbench-shell/validation` (1600), `sdk-headless/sdk_headless` (1585),
`runtime-engine-solver/validation` (1480),
`runtime-installer/deployment_update` (1475) and
`runtime-agent-cli/sdk_operator` (1385). The first coordinate needs four
independent checks: installed macOS recovery, installed Windows recovery,
an independent operator reopening the six-case beam project, and the
Workbench PWDT Store-to-Agent journey.

Start with an installed Workbench write interrupted **after** commit and
**before** acknowledgement. Take control, edit a load, close and reopen.
Match the saved version to the original operation, preserve the human edit
and require exactly one submission. A missing receipt must not trigger an
automatic retry. A passing run still needs review against each named scope;
it cannot certify a Windows run or an unrelated service-loss case.

Nine of the 18 added scenarios are open:

| Owner | Missing evidence |
| --- | --- |
| Shared desktop | Kill the host at the receipt boundary and reconcile by identity after restart. |
| Workbench | Reopen after takeover during a pending write, not merely during inference. |
| Hub | One installed, approved, real provider run from a blank project through all windows and an independently reopened report. |
| Hub security | Installed, isolated credential relaunch, endpoint change, rotation and deletion. |
| Installer | Match remote Linux Agent identity, build and solver receipt to an actual job without lifecycle actions. |
| Runtime protocol | SDK-built package from central and offline routes through native entry, with negative controls. |
| Workbench / SDK | Repeat the portable gate through Python and Elixir in addition to Rust and Workbench. |
| Headless runtime API | Current three-language execution evidence without skipped suites or cases; do not promote the 2.15.0 baseline. |
| Benchmark evidence | Refresh the native source fingerprint and the entire 1M catalog, including the new electrical conduction case. |

## Reproduce

Run from the repository root. The parity case needs the Workbench test
dependencies, Rust SDK example and isolated local Agent listeners. The regular
Rust suite ignores this live case; request it explicitly.

```sh
cargo test --locked --manifest-path workers/rust/Cargo.toml -p kyuubiki-protocol --lib tests::operator_task_ir::
cargo build --locked --manifest-path sdks/rust/Cargo.toml --example workflow_gate
cargo test --locked --manifest-path workers/rust/Cargo.toml -p kyuubiki-cli --test headless_live parallel_solves::workbench_rust_gate_parity -- --exact --ignored --nocapture
cargo test --locked --manifest-path workers/rust/Cargo.toml -p kyuubiki-script-runner
make test-lab-cantilever-evidence test-lab-cantilever-rehearsal
make check-module-topology check-module-function-matrix check-module-extension-standard
make check-module-function-coverage-tensor check-verification-evidence-surface check-test-coverage-posture
make check-desktop-ui-validation check-orchestra-long-workflow-takeover-operational-qualification check-usability-release-gate
make check-version-line check-doc-book check-doc-inventory check-desktop-shared audit-project-organization
```

Additional evidence checks (the first command reads retained reports only).
SDK and benchmark verification use a retained `current` file when present;
otherwise the command prints and checks the 2.15.0 path. Invalid current
evidence never falls back. Supply `HEADLESS_RUNTIME_API_REPORT` or
`BENCHMARK_QUALIFICATION_REPORT` to check a candidate directly.

```sh
make check-runtime-api-verification check-orchestra-benchmark-qualification
make qualify-protocol-validation OUTPUT=tmp/protocol-review.json
make qualify-orchestra-benchmark OUTPUT=tmp/orchestra-review.json
```

These two checks are expected to **fail** at this checkpoint. They identify
the incomplete scale archive and skipped SDK cases, respectively:

```sh
make check-benchmark-qualification
make qualify-headless-sdk-validation OUTPUT=tmp/headless-review.json
```

To reproduce the two isolated follow-ups, using temporary journals and
test-only loopback listeners rather than an installed daily service:

```sh
make test-sdk-modal-recovery
cargo test --locked --offline --manifest-path sdks/rust/Cargo.toml --lib cantilever::sweep::tests:: -- --ignored --test-threads=1
```

To rerun the desktop suite instead of just checking its retained report,
write to a fresh temporary file first. Do not substitute a failed run.

```sh
make qualify-desktop-ui-validation OUTPUT=tmp/desktop-ui-review.json
make check-desktop-ui-validation DESKTOP_UI_VALIDATION_REPORT=tmp/desktop-ui-review.json
```

For the Hub lookup use the [pinned Lese test setup](../docs/tutorial-pwdt-automation.html#leselang-compatibility)
and a new temporary directory. The Hub lookup tests both success and
failure during catalog refresh. It does not grant permission to solve.

```sh
review=evidence/lab-cantilever/cantilever-cross-host-20261127/cantilever-linux-review.kyuubiki
scratch=$(mktemp -d)
unzip -n "$review" project.json -d "$scratch"
KYUUBIKI_PILOT_PROJECT_JSON="$scratch/project.json" KYUUBIKI_PILOT_HANDOFF_ARCHIVE="$review" \
  node --test --test-reporter=tap tests/integration/hub-leselang-navigation.test.mjs
```

Read `tmp/module-function-coverage-tensor.md` and
`tmp/module-function-coverage-tensor.json`. The two projections under
`evidence_grade_calibration` count required cells only. To isolate the
GUI portion without truncating to the shortest review list:

```sh
jq '.evidence_grade_calibration.by_paradigm.gui_automation,
    (.release_readiness.planning_queue[] | select(.paradigm == "gui_automation")
     | {module_id, achieved_grade, target_grade, open: [.qualification_gaps[].id]})' \
    tmp/module-function-coverage-tensor.json
```

The report checks retained files and text anchors; it does not rerun the
Mac trial or call a model. A changed claim needs a fresh review. Do not
sum overlapping test filters, native candidates and installed runs.
