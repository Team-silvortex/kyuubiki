# daji 3.x

This is the active-status entrypoint, not an accumulated release diary.
The current development point in this line is `daji 3.10.6`.
The current [source revision](version-line.md#source-revisions) is `daji 3.10.6.c`.
Read the [HTML chapter](book-ch02-version-line.html) for a WebView-friendly
summary, or choose a task in the [documentation map](README.md).

[Describe a study in Hub](tutorial-first-research.html#study-request), inspect the [six solved designs](tutorial-first-research.html#optical-support), or [run a packaged workflow](tutorial-composite-workflow.html#workflow-run-panel) without a model connection.
[Define how the results appear](tutorial-composite-workflow.html#workflow-result-panel) and [preview changes to a workflow parameter](tutorial-composite-workflow.html#lese-parameters).

[Start a Lese study in Hub](tutorial-pwdt-automation.html#hub-lese-mission), inspect the saved case behind a recommendation and [compare load cases in Workbench](tutorial-pwdt-automation.html#load-case-batches).
The [instrument support trials](../releases/snapshots/3.10.3.json) show why a design that passes four loads can fail under reversed side loads.
[Build a truss from a blank project](tutorial-pwdt-automation.html#blank-project-truss) and [bind Lese scripts to saved models](tutorial-pwdt-automation.html#project-scripts).
Existing revision-3 research libraries require a [copy upgrade to revision 4](data-lifecycle.html#sqlite-maintenance); opening a project does not run its scripts.
Start a [bounded study from Hub](tutorial-pwdt-automation.html#automatic-study) and inspect the saved solver job.
The separate [cold Lese handoff](tutorial-pwdt-automation.html#beam-lese-authoring) checks that an existing first solve is not submitted twice.
Use [Workbench](tutorial-first-research.html#beam-design-sweep) to compare beam sections across load cases.
The [Rust workflow](tutorial-headless-rust.html#robust-workflow) checks the requested solve count before dispatch.
A separate [3D study](tutorial-headless-rust.html#coupled-step) tests where a beam estimate stops being reliable.

Hub keeps the selected Agent in view across refreshes and language changes.
The [runtime panel](language-packs.md#projects-subgraphs-and-runtime-controls)
distinguishes a stopped service from an unavailable reading.
The [localization checks](language-packs.md#ui-module-contract) cover 34 locales;
they are not a claim that every screen has been translated.

## Version And Evidence Ledger

Reviewed January 1, 2027. Distinguish these identities before reproducing a run:

| Identity | Recorded state | Authority |
| --- | --- | --- |
| Active product line | `daji 3.x`, calibration profile `daji-3-10-automation` | [Version policy](../config/version-line-policy.json), [brand](../assets/brand/brand.json) |
| Source revision | `3.10.6.c`, based on `502e07af` | [Changes](../CHANGELOG.md); [book manifest](book-manifest.json) |
| Packaging and shipping baseline | `3.10.6` | [Release snapshot](../releases/snapshots/3.10.6.json) |
| Sealed lab candidate | `3.8.4`, RC1 build 3080401; new build configuration 3080501 has no installation evidence | [Operator card for the sealed build](lab-workbench-rc1-card.html) |
| macOS installation | `3.10.6`, three arm64 apps and matching runtime, verified December 27 | [Installation snapshot](../releases/snapshots/3.10.6.json), [installed startup receipts](../releases/usability-evidence/3.10.6/macos-installed-desktop-smoke-atomic.json) |
| Previous runtime | `3.10.5` and its original revision-4 library retained for rollback | [Copy checks](data-lifecycle.html#sqlite-maintenance): verified backup, matching counts of 246 jobs and 246 results before new work |
| Development GUI automation | [Lese 0.5.2](tutorial-pwdt-automation.html#leselang-compatibility), [pinned source](../config/leselang-test-lock.json) | The three desktop hosts and optional Rust SDK adapter use the same revision. [Local handoff check](../reports/tensor-recalibration-20261229.md), not an installation or paid model run. |
| December 27 installed GUI automation | Lese 0.5.1, installed 3.10.6 on one Mac | [Real model, three solved sections](../reports/installed-optical-3106.md), saved inputs and results read back using the Python SDK. Not a multi-host test. |
| December 30 installed candidate | Updated Hub and runtime `3.10.6-cold.4` on one Mac, not a packaged .c release | [Only the final choice was missing](../reports/installed-optical-cold-resume-3106.md#decision-only-recovery). One fresh request, six jobs read back, no new solves. The HTML and JSON agreed with the project. |
| Sealed 3.8.4 candidate provenance | `0e2ff1e4` plus lab version-alignment changes | Working-tree build, not a clean release commit |
| Desktop evidence | Browser checks cover panel layouts, project handoffs, object selection and a 100,000-node WebGL round trip | These checks do not qualify a new native installation |

A commit subject does not update package metadata or installed files. The last
recorded installation is not a live health check. Local builds do not publish
download artifacts or SDK packages, and protocol/schema versions do not follow
product SemVer mechanically.

## Current Source Progress

The mainline is correctness, bounded resource use and safe recovery for an
agent-driven research journey. Keep numerical algorithms in Solver and task
execution/publication in Engine and Agent; the GUI is not runtime authority.
For the source design, see [who can approve, stop or publish a study](book-ch03-architecture-boundaries.html#study-ownership)
and [when to use callbacks or the optional Lese adapter](book-ch06-sdk-surfaces.html#choose-control).
These are design boundaries, not additional installed acceptance results.

| Area | Retained change | Scope |
| --- | --- | --- |
| Final choice | [Reconcile earlier attempts before asking a new model to choose](tutorial-first-research.html#optical-final-choice). | A reservation stops automatic retries. Attempt counts are not a bill. An unconfirmed write still requires reconciliation. |
| Session ownership | [Keep stored receipts separate from live dispatch and recovery](../reports/study-session-decoupling-20261229.md). | Local development checks on top of `502e07af`; no new storage format or remote failover claim. |
| Study handoff | [Send a draft for one solve](tutorial-headless-rust.html#study-return) or [continue one graph through Workbench, Rust and Workbench](tutorial-headless-rust.html#study-session). | Development tree on `3c78965e`. Two graphs, service restart at a committed pause, one SQLite store and two local Agents. Not an installed, cross-machine or mid-solve recovery trial. |
| First study | Start a cantilever study from Hub or Workbench, refine feasible thicknesses, compare [individual and combined changes](lab-first-pilot.html#sensitivity), and reopen verified sweeps offline. | End-loaded rectangular beams under linear elasticity. The example ranges are not measured tolerances or a manufacturing approval. |
| Experiment design | [Screen manufacturable thicknesses](lab-first-pilot.html#optimization), [choose spans and probes](lab-first-pilot.html#plan-joint) and check stiffness and fixture motion against a third load. | The examples use simulated fixture motion, not contact simulation or physical clamp measurements. |
| Sequential measurement | [Resume from the journal](lab-first-pilot.html#sequence-log), recheck the baseline and [compare follow-up tests](lab-first-pilot.html#sequence-stress) across fixture changes. | The walkthrough uses simulated readings. A proposed measurement is not an observation. |
| Composite workflows | [Review a subgraph migration and compare real jobs](tutorial-composite-workflow.html#portable-gate) using the same gate in Workbench, Leselang and Rust. | Only listed metrics and load cases are covered. A saved report cannot authorize an upgrade. |
| Workflow resources | [Declare physical usage](tutorial-operator-sdk.html#physical-resources) separately from the local price snapshot. | A resource plan is not a record of consumption or an invoice. |
| Agent API security | Native TLS/token transport, Rust SDK configuration, endpoint-bound Workbench credentials and default LAN admission protection | Local contract/transport evidence; authenticated multi-host Mesh and Python/Elixir parity remain separate acceptance work |
| Workspace store | Project-scoped browsing, filtering and package details with backend integration contracts | Self-host source support; production account/subscription/publishing integration is not claimed complete. [Contract](operator-store-integration.html) |
| PWDT package identity | Match recipe/runtime source and version exactly before using a stored script | Reject mismatched provenance rather than falling back to another catalog; PWDT remains GUI automation, not the Headless SDK |
| Model API connection | Choose a provider and model. Use session credentials or explicitly save a protocol/endpoint-bound reference in supported native Hub builds. | Isolated storage and UI binding tests are not an installed Keychain relaunch. The earlier November 4 plan-only request does not qualify the [Lese journey](tutorial-pwdt-automation.html#hub-lese-mission). |
| Model configuration and bounded research | Grouped service/model controls, collapsed details, searchable catalog, stale-response and locale-notice fixes; Rust SDK boundary-case identities and numerical-band classification | Production export checked at desktop/mobile widths; a separate 26-workflow synthetic research round passed deterministic gates and advisory review. Not general material qualification. [Research evidence](../reports/model-research-boundary-and-connection-20261104.md) |
| Distribution alignment | Development documentation, package manifests, SDKs and language packs target 3.10.6 | No public binary publication is implied. The sealed RC1 is a fixed artifact. |
| Solid mesh refinement | Live, quiet, SDK export and the three-grid background study support Tet4 (default) or Tet10. [Reopen by study ID](tutorial-pwdt-automation.html#solid-background-order) to read the archived case and results. Tet10 can [resume completed grids on a matching Agent build](tutorial-pwdt-automation.html#solid-study-build-mismatch). It checks edge nodes, equilibrium and energy against external work; two width grids also have an [independent reference](tutorial-pwdt-automation.html#solid-pressure-width-reference). | The directional cantilever, support comparisons and analytical reference studies still use P1. Mesh stability is not a stress accuracy or laboratory validation claim. |
| Editor mesh convergence | PWDT and Leselang reapply declared edges on rectangular plate meshes and read back the resultants at each level | [Three-grid local Agent run](lab-first-pilot.html#edited-panel): same coarse peak as ordinary solve, but the displacement was not stable. |
| Harmonic assembly and arithmetic | Preserve coefficient/product tails, original-equation checks and checked complex ranges | Selected source kernels and manufactured/physical fixtures, not general physical qualification |
| Workflow payload ownership | Move owned inputs and final-port values without redundant copies | In-process ownership; required independent retained copies remain |
| Workflow cancellation | Poll admission, node and completion boundaries even under skip policy | Cooperative local cancellation, not preemption of opaque callbacks |
| Terminal recovery diagnostics | Isolate malformed history and bound the final message before reconciling an active job to its retained terminal state | Same-entry reason or state fallback leaves raw evidence unchanged; manual scans and coordinator restarts continue to later healthy jobs. Local diagnostic regression, without new replay authority; commit fencing is covered separately below. [Evidence](../reports/workflow-terminal-diagnostics-20261028.md) |
| Terminal recovery commit | Compare the complete runtime and current job together under the existing ownership guard; reject stale decisions and retain independent terminal jobs | Local SQLite races/write rollback and JSON persistence-fault regressions; rejected reconciliation marks the scan interrupted without counting a completed pass. Healthy siblings progress while ownership remains valid. [Commit evidence](../reports/workflow-terminal-diagnostics-20261028.md#atomic-terminal-reconciliation-follow-up) |
| Legacy workflow recovery | Use the same paired commit before blocking a recognized legacy workflow; count only failures committed by this scan | Replaced/deleted evidence cannot apply the stale block. Independent terminal jobs remain untouched; plain jobs without workflow runtime are still skipped, not inferred failed. Rejected writes interrupt the scan with a legacy-specific reason. [Legacy evidence](../reports/workflow-terminal-diagnostics-20261028.md#legacy-recovery-commit-follow-up) |
| Dispatch refusal snapshot | Bind claim/replay refusal to the exact runtime checked, rather than re-reading a replacement before blocking | Local SQLite races, initial-dispatch controls and JSON write failures; unresolved dispatch recovery interrupts the scan, while independent terminal jobs stay skipped. No new replay or automatic retry authority. [Refusal evidence](../reports/workflow-terminal-diagnostics-20261028.md#dispatch-refusal-snapshot-follow-up) |
| Pending completion refusal | Bind invalid/missing checkpoint decisions to both the inspected job and runtime; preserve publication-only retry after stale writes or missing runtime | Local SQLite interleavings and shared JSON controls retain newer evidence without replay or record recreation. Known finalizers may publish via manual dispatch; retries for absent runtime stop when the job is gone or terminal. [Completion evidence](../reports/workflow-terminal-diagnostics-20261028.md#pending-completion-refusal-follow-up) |
| Durable finalization phase | Persist `finalizing` with the completion checkpoint in the existing paired commit | Checkpoint removal cannot reopen graph replay after coordinator or OS-process restart while the phase is retained. Late execution writes are fenced; missing/corrupt handoffs block rather than rebuild from memory. Whole-runtime deletion/rollback and physical power loss remain outside this evidence. [Phase evidence](../reports/workflow-terminal-diagnostics-20261028.md#durable-finalization-phase-follow-up) |
| Selected-input attribution | Name the actual fallback source without weakening readiness or named-input bindings | Fresh Rust execution traces and direct lineage |
| Requested output retention | Keep requested published outputs despite optional ports, cache hints or later consumers | Local result retention, not a durable checkpoint |
| Execution receipts | Align Orchestra branch/failed-fallback traces with Rust and actual publications | Shared fixture, local API routing and SQLite result readback |
| Skipped-node receipts | Never claim consumption for nodes that did not execute; keep dependency retirement separate | Shared branch/failure fixture, retained raw outputs and local SQLite readback |
| Named-source integrity | Preserve sibling metrics and failure markers instead of selecting a same-named nested field | Shared Rust/Orchestra fixtures, legacy wrapper controls and local SQLite readback |
| Summary-result admission | Reject failed final status before reduction or scoring; never count collection status as a candidate | Six shared Rust/Orchestra operators, raw-result retention, local API jobs and SQLite readback |
| Summary comparison range | Skip disabled operations, handle zero baselines and reject unrepresentable requested metrics | Shared range fixtures, bounded rescaling, graph isolation and local SQLite readback |
| Summary reduction range | Preserve bounded aggregate tails and finite means; validate normalization before clamping and scores before ranking | Shared three-operator fixtures, malformed options, graph isolation and local SQLite readback |
| Official SDK durable modal research | Direct native Agent, four independently checked heterogeneous modes, disk export and original-identity recovery after process kill | Small local macOS source-built example; not installed acceptance or general modal qualification |
| SDK lost-admission recovery | Retain typed input intent before dispatch; reconcile the original receipt after a lost reply without resubmission | Real local Agent relay faults and process kills; failed/unknown/missing or mismatched records cannot publish results |
| Direct SDK RPC boundaries | Unique per-process request sequence, strict reply identity/state checks and configurable byte/time budgets | Local protocol fault tests plus real Agent progress/results; not authentication or cancellation authority |
| SDK failure-context recovery | Validate inner terminal receipts and retain original failure identity, code and diagnostics after lost replies or timeout | Real local Agent timeout and restart; diagnostics do not authorize replay or result publication |
| Research export publication | Independently validate before staging and after disk readback; publish result and verification together | Local single-writer example with forced export-process termination; pending files are not results or power-loss evidence |
| Retained research readback | Offline, read-only input/intent/receipt/result binding and independent physical revalidation | Agent stopped during checks; mixed, damaged and pending-only evidence rejected without repair or resubmission |
| Research evidence read boundary | Bounded regular-file reads, unique JSON object keys and truly absent-only optional admission | Real-export negative controls plus exact-limit/parser tests; example-local policy, not a global model-size cap |
| Retained terminal consistency | Compare original identity and known terminal payload across observations, not just matching handles | SDK history-aware fetch plus online/offline example conflicts; caller-retained history, not automatic replay or a global cache |
| Retained result content | Bind separately decoded result values to the original completed receipt with typed numeric comparison | SDK gate plus stopped-Agent readback; file hashes, result consistency and physical checks remain separate |
| Modal research result metadata | Recheck echoed input, angular frequencies, declared shape norms and frequency extrema | Shared research reference blocks inconsistent publication/readback; no new Solver qualification or generic SDK physics policy |
| Recovery local preflight | Reject invalid retained content and unusable output destinations before remote observation | SDK depth gate and example admission/path checks; local connection probes, no automatic replay or filesystem reservation |
| Research record publication | Stage and synchronize complete records before no-replace final-name publication | Forced writer termination before/after dispatch, original-task recovery and unchanged pending evidence; not host-power-loss durability |
| Offline interrupted-export recovery | Revalidate a retained completed receipt and regenerate derived results into a new directory without an Agent | No replay, staging promotion or source changes; existing published evidence must be verified, not bypassed |
| Durable store readiness | Typed SDK descriptor states gate new research submission before local records or dispatch | Busy/unavailable is not missing-task evidence; readiness is a snapshot, not a reservation or recovery prerequisite |
| Durable admission refusal | Preserve capacity reason and bind explicit non-admission to the actual submission attempt | Real full-store refusal, lost reply and process restart; no execution handle, historical absence proof or automatic replay |
| RPC payload ambiguity | Reject nested duplicate keys before constructing retained result, failure-detail or progress values | Raw-message fixtures and real modal receipt recovery; exact numeric representation retained, no new execution/retry authority |
| Missing-execution boundaries | Reject contradictory absence reports; preserve native missing/corrupt-record errors before export | Real orphan restart and exact-record restoration; interrupted admission remains unknown, no automatic repair or historical absence guarantee |
| Lost terminal receipts | Retained completed/failed history rejects a missing native receipt after live loss and Agent restart | Intact prior exports remain offline-verifiable; diagnostic unknown receipts are not verified results, and exact restoration is explicit |
| Native store write failures | Real admission/receipt pending-file collisions block new durable work while retaining prior result reads | Explicit restart discards pending files without completing or replaying uncertain work; not disk-full or directory-sync fault qualification |
| Native record ambiguity | Reject duplicate decoded JSON keys in checksummed Agent records before typed decoding or publication | Real result/error corruption and restart controls; checksums are integrity checks, not authentication, and exact original restoration remains explicit |
| Stored terminal envelope | Reject unknown response/error envelope fields before typed decoding can erase contradictions | Result and error-detail payloads remain open; real completed/failed modal recovery, duplicate lookup, export rejection and exact restoration; shared RPC decoder unchanged |
| Stored admission identity | Validate bounded identity text, digest shape and method family before reservation and when reading a record; bind duplicates to both method and digest | Invalid matching admission/receipt pairs fail native inspection and returned-page discovery; explicit original restoration only; no registry lookup, payload rehash or authentication claim |
| Native store bootstrap | Refuse a new owner identity when an absent/empty owner lock coexists with any retained entries | No relabeling of old tasks or cleanup of unowned pending records; restore original owner bytes; an entirely empty store can still initialize and complete store loss remains outside this gate |
| TaskIR cache readability | Decode bounded responses before retention, reserving depth for the complete fetch reply; fail explicit reads instead of returning retained null results | Local cache boundary and fault-injection tests; original execution, expiry, capacity and no-replay policy unchanged; not restart durability or new scientific qualification |
| Control-plane RPC state | Reject repeated decoded keys before terminal/progress validation; share terminal-state checks between live replies and recovered receipts | Ambiguous replies leave managed TaskIR unknown without peer replay; fixed parser diagnostics do not echo frames, invalid recovery replies are distinct from unreachable endpoints; numeric values and valid failover remain supported, with no new decoded-heap cap |
| Control-plane RPC waiting | Share a network budget across connect/send/receive after encoding; close one-shot sockets without draining abandoned output | Stalled readers release execution capacity while managed attempts remain unknown, never peer-replayed; both Erlang network backends tested locally, with synchronous callbacks/decoding and remote cancellation outside the guarantee |
| Cancellation identity validation | Require bounded integer generations and exact typed acknowledgement targets; distinguish malformed replies from unreachable Agents | Raw TCP and aggregate-count checks retain unknown outcomes and unchanged history; no retargeting, job-wide fallback, terminal proof or replay authority |
| Dispatch inspection snapshot | Recheck the entire selected task/digest record set after the last Agent probe, including truncated rows and retained counts | Stale observations fail without returning cancellation targets; healthy transitions allow a fresh read, unchanged journal restarts remain compatible; no probe retry, cross-store atomicity or new execution authority |
| Cancellation send handoff | Revalidate the selected dispatch observation after endpoint discovery, before issuing cancellation | Queued discovery cannot bypass changed or damaged history; post-send registration/unknown outcomes remain truthful, without retargeting, automatic retry or terminal proof |
| Cancellation directory | Immediate cleanup and durable sweeps share current original-endpoint lookup before observation and sending | Cached descriptions do not retain endpoint membership; outages preserve earlier receipts without fallback, while durable delivery retains its separate authority checks |
| Cancellation state consistency | Validate state, attempt count, reason, nonce and bound-target combinations before durable actions; apply entry validation to summaries | Contradictory resealed records stay untouched and cannot trigger cancellation or claim acknowledged counts. Legal crash reservations retain their attempt budget; independent valid jobs still progress. [Local evidence](../reports/workflow-durable-cancellation-20261013.md#cancellation-state-consistency-follow-up) |
| Cancellation record mutation | Re-read durable records at each action and reject stale paired job/result commits | Local concurrent-writer tests preserve annotations, fence replacement/deletion without resurrecting records, and keep a healthy sibling moving. Fresh recovery retains the attempt budget; no atomic network send or remote termination claim. [Local evidence](../reports/workflow-durable-cancellation-20261013.md#cancellation-record-mutation-follow-up) |
| Cancellation process-crash recovery | Reopen SQLite/JSON in a new VM after SIGKILL before or after receipt persistence | Uncommitted acknowledgements retain exact-target bounded retry; committed receipts are not replayed. Untouched work progresses and three consecutive crashes cannot reset the attempt cap. Local POSIX process-loss evidence, not physical power-loss or native-Agent qualification. [Crash evidence](../reports/workflow-durable-cancellation-20261013.md#cancellation-process-crash-follow-up) |
| Durable cancellation handoff | Recheck membership after target binding/authorization, then reauthorize the same durable delivery token after lookup | Removed nodes, replaced reservations and corrupt intents cannot authorize the stale send; bounded retry retains the exact target, not termination proof or an atomic directory/storage transaction |
| Cancellation lease reacquisition | Fence bind, authorization and receipt writes by a fresh in-memory acquisition identity; ordinary renewal preserves it | Same-process takeover and storage return cannot revive old delivery authority; exact-target retry remains bounded, without new persisted fields or atomic network authority. [Local evidence](../reports/workflow-durable-cancellation-20261013.md#lease-acquisition-authority-follow-up) |
| Whole cancellation sweep | Pin launch authority across all entries/jobs and recheck it after initial directory lookup; halt on authority loss | Old workers cannot acquire new tokens or consume later attempts after takeover/restart/storage return; fresh recovery discards observation caches but retains bound targets. [Local evidence](../reports/workflow-durable-cancellation-20261013.md#whole-sweep-authority-follow-up) |
| Busy cancellation handoff | Deduplicate the busy worker's input before bounded selection; coalesce valid triggers in the coordinator and hand off under current authority | 128 pending IDs, 16 per batch, fixed 30-second wait; duplicate prefixes cannot hide later distinct jobs. Not a durable queue, automatic unknown-outcome retry or termination proof. [Queue evidence](../reports/workflow-durable-cancellation-20261013.md#bounded-cancellation-handoff-follow-up), [prefix regression](../reports/workflow-durable-cancellation-20261013.md#busy-duplicate-prefix-follow-up) |
| Cancellation batch continuation | Hand off unvisited later jobs when an idle-start sweep reaches its job/time limit; deduplicate IDs within one trigger | Uses the original wait deadline and bounded queue. Partial current jobs, abrupt worker loss and authority/storage failure still need later durable recovery, not implicit unknown-outcome retry. [Local evidence](../reports/workflow-durable-cancellation-20261013.md#idle-sweep-continuation-follow-up) |
| Cancellation input isolation | Validate before idle result lookup and before bounded handoff selection; count only distinct valid IDs | Malformed prefixes cannot consume queue slots or strand later batches; one diagnostic marker preserves the input error without retaining raw malformed values. Authority checks and retry limits remain. [Input evidence](../reports/workflow-durable-cancellation-20261013.md#cancellation-input-isolation-follow-up), [selection regression](../reports/workflow-durable-cancellation-20261013.md#cancellation-valid-id-selection-follow-up) |
| Cancellation queue admission | Ignore empty/all-invalid or wholly capacity-rejected hints without rearming existing work; retire elapsed waiting state before accepting a still-valid new trigger | Rejected overflow cannot shorten accepted work's deadline; partial/overlapping admission retains the earliest deadline. Delayed expiry cannot poison fresh work or revive unmentioned IDs; exact-target attempt limits remain. [Expiry evidence](../reports/workflow-durable-cancellation-20261013.md#cancellation-admission-expiry-follow-up), [capacity regression](../reports/workflow-durable-cancellation-20261013.md#cancellation-capacity-admission-follow-up) |
| Partial cancellation recovery order | Prioritize pending entries with fewer persisted attempts; ties keep capture order | Bounded read-only selection within one verified intent; exact targets, stored order and attempt limits remain unchanged. Not global fairness or automatic partial-job continuation. [Local evidence](../reports/workflow-durable-cancellation-20261013.md#partial-intent-fairness-follow-up) |
| SDK recovery index | Read one bounded, store-pinned admission page with ordered unique IDs and validated continuation | Mixed completed/failed/interrupted native work survives process restart; listings are not result validation, atomic snapshots or replay authority; restart after filesystem repair to rescan capacity |
| Durable inventory admission fence | Check finalized record names, regular-file types and encoded lengths before reserving fresh execution; latch mismatches as admission-blocked | Bounded metadata only, not content verification or concurrent-writer protection; intact reads and healthy in-flight completion remain available; explicit inspection/restart rescans counts |

Follow the evidence rather than treating this table as a new combined run:

- [Harmonic assembly](../reports/harmonic-assembly-20261024.md),
  [inertia tails](../reports/harmonic-inertia-precision-20261024.md),
  [residual bounds](../reports/harmonic-residual-enclosure-20261024.md) and
  [many-term residuals](../reports/harmonic-residual-many-term-20261024.md).
- [Payload ownership](../reports/workflow-payload-ownership-20261024.md) and
  [cancellation boundaries](../reports/workflow-cancellation-boundaries-20261024.md).
- [Selected-input attribution](../reports/workflow-selected-input-20261024.md),
  [output retention](../reports/workflow-output-retention-20261024.md) and
  [execution receipts](../reports/workflow-execution-evidence-20261024.md) and
  [skipped-node receipts](../reports/workflow-skipped-input-evidence-20261024.md).
- [Named-source integrity](../reports/workflow-named-source-integrity-20261025.md) and
  [summary-result admission](../reports/workflow-summary-admission-20261025.md).
- [Summary comparison range](../reports/workflow-summary-comparison-range-20261025.md) and
  [summary reduction range](../reports/workflow-summary-reduction-range-20261025.md).
- [Official Rust SDK durable modal research](../reports/headless-durable-modal-research-20261025.md)
  connects the public SDK, real Agent, independent physical readback and process-kill
  recovery. Its bounded scope does not close the installed cross-language or
  heterogeneous long-bending qualification requirements.
- [Lost-admission recovery and input binding](../reports/headless-durable-admission-recovery-20261025.md)
  adds real acknowledgement loss, pre-dispatch loss and changed-input negative
  controls to that same bounded SDK journey, not a new numerical qualification.
- [Direct SDK RPC boundaries](../reports/headless-rpc-transport-boundaries-20261025.md)
  covers request-ID collisions, contradictory/foreign replies, bounded framing
  and deadline enforcement without changing solver algorithms or tolerances.
- [SDK failure-context recovery](../reports/headless-failure-context-recovery-20261025.md)
  adds strict inner terminal receipts and original solver error readback after
  timeout and process restart. The fresh SDK suite has 148 passes; its 11 opt-in
  real-Agent tests also passed separately, without claiming installed acceptance.
- [Research export publication](../reports/headless-modal-export-publication-20261025.md)
  rejects invalid physical results and staged corruption, preserves old exports,
  and recovers after an export-process kill without rerunning the solver. Its
  fresh SDK run has 149 passes and separately executes all 14 opt-in live tests.
- [Offline retained modal readback](../reports/headless-modal-offline-readback-20261025.md)
  makes export consumption executable, not only a documentation requirement.
  It checks saved identity and bytes, recomputes physical diagnostics and never
  modifies the retained files. It also fixes and deterministically tests the
  fault relay's accepted-socket blocking mode; no Solver algorithm is changed.
- [Bounded modal evidence reader](../reports/headless-modal-evidence-boundaries-20261025.md)
  fixes dangling admission links being mistaken for missing records and rejects
  oversized or ambiguous evidence. This run has 156 SDK passes and separately
  executes 18 opt-in live tests on macOS; earlier counts remain dated evidence.
- [Retained terminal observation consistency](../reports/headless-terminal-observation-consistency-20261025.md)
  rejects conflicting success/failure records and replaced terminal payloads,
  including physically admissible but different mode shapes. Its SDK run has
  162 passes and separately executes all 19 live tests on macOS.
- [Retained result-content binding](../reports/headless-result-content-binding-20261025.md)
  fixes signed-zero substitutions escaping ordinary JSON equality. Rehashed
  sign, low-bit and numeric-type changes fail despite satisfying the physical
  reference; equivalent formatting remains valid. This source run has 167 SDK
  passes and separately executes all 20 opt-in live tests on macOS.
- [Modal result metadata validation](../reports/headless-modal-metadata-validation-20261025.md)
  closes unchecked reported fields rather than changing Solver numerics. Both
  publication and stopped-Agent readback reject 38 inconsistent result copies,
  including coherently rehashed records. Full-suite results are retained in
  that report, not added to earlier overlapping counts.
- [Recovery local preflight](../reports/headless-modal-local-preflight-20261025.md)
  makes known local record/path failures precede network access and export
  creation. Connection probes verify zero calls on local rejection; genuine
  missing-admission recovery and later remote-conflict detection remain intact.
- [Research record publication](../reports/headless-modal-record-publication-20261025.md)
  closes the partial-admission write window. Forced process termination before
  dispatch never creates/replays work; after dispatch, fresh inspection recovers
  the original task without promoting partial or complete pending records.
- [Offline interrupted-export recovery](../reports/headless-modal-offline-export-recovery-20261025.md)
  continues after a killed exporter while the Agent remains stopped. It reads
  only complete retained receipts, rechecks physics and publishes into a new
  directory; negative controls prevent bypassing published or conflicting evidence.
- [Durable store readiness](../reports/headless-durable-store-readiness-20261025.md)
  distinguishes descriptor busy/unavailable/disabled/admission-blocked states
  before new submission. Real lock contention preserves the original task and
  recovery error context; a known ID cannot override a broken store binding.
- [Durable admission refusal](../reports/headless-durable-admission-rejection-20261025.md)
  preserves the native capacity decision instead of misreporting a receipt schema
  error. Lost refusal replies stay uncertain; old receipts remain readable and
  explicit duplicate observation does not allocate new execution records.
- [RPC payload ambiguity](../reports/headless-rpc-json-ambiguity-20261025.md)
  rejects repeated nested keys before they can erase contradictory execution
  flags or result values. Numerical representation controls and an original
  real-Agent receipt read after process restart preserve the existing contract.
- [Missing-execution boundaries](../reports/headless-missing-execution-boundaries-20261025.md)
  prevents `not_found` from also claiming admitted execution or resumability.
  Real missing admissions, orphan receipts and checksum faults block export;
  restoring original evidence recovers only the state it actually supports.
- [Cancellation identity validation](../reports/orchestra-task-completion-20261005.md#control-plane-cancellation-identity-follow-up)
  rejects numerically equal but differently typed generations and malformed
  replies without counting a cancellation registration or rewriting history.
  Invalid protocol evidence stays distinct from an unreachable original endpoint.
- [Dispatch inspection snapshot](../reports/orchestra-task-completion-20261005.md#dispatch-inspection-snapshot-follow-up)
  rejects cached observations after storage loss or concurrent record changes.
  The final batch check covers earlier replies and hidden rows without repeatedly
  scanning inventory per attempt; unrelated task/digest updates remain independent.
- [Cancellation send handoff](../reports/orchestra-task-completion-20261005.md#cancellation-pre-send-handoff-follow-up)
  prevents an endpoint-discovery wait from authorizing cancellation using stale
  history. After sending, exact acknowledgements and unknown delivery stay
  distinct; neither becomes permission to replay or repair history.
- [Immediate cancellation directory](../reports/workflow-scoped-cancellation-20261013.md#live-directory-follow-up)
  revalidates static and registry membership before each send without reprobing
  the same endpoint. Lookup time consumes the original delivery-start budget;
  known registration and lost-acknowledgement uncertainty survive later outages.
- [Durable cancellation directory](../reports/workflow-durable-cancellation-20261013.md#durable-directory-handoff-follow-up)
  closes the independent expiry-sweep gap without changing the bound execution
  target. New directory/budget reasons remain sealed and limited to three attempts;
  a final durable authority check rejects changes during directory lookup.

The November 4 alignment and installation pass records 1,982 frontend unit
passes, 150 native-runtime passes with three ignored opt-in tests, seven browser
interaction passes and three installed-shell startup passes. Installed Workbench
observation confirms the model configuration, Agent TLS/token panel and store
browse/filter/detail flow. These scopes do not replace physical, distributed or
cross-language acceptance. [Rebuild evidence](../reports/daji-3.7.7-local-rebuild-20261104.md).

The earlier summary reduction report records 3,544 web tests with zero failures
and 77 skips, plus 758 passed Rust Engine/selected integration tests and one
ignored test. These are that report's source checks, not coverage percentages,
a new Solver-wide campaign, remote CI results or installed acceptance. Overlapping
earlier report counts must not be added.

## Current Acceptance Queue

The [December 29 recalibration](../reports/tensor-recalibration-20261229.md)
covers 13 modules and 12 paradigms. All 81 required coordinates have structural
evidence. Of 220 required dimension grades, 193 meet target. The previous
63/108 scenario results stand. The new installed check for [changing one
condition and handing back the task](book-ch03-architecture-boundaries.html#changed-goal)
is open: 63/109. A coordinate needs both grades and scenarios:
49/81 meet all targets. Of the 32
open coordinates, 25 are P0. A separate P0 usability decision is still open.
Readiness remains `blocked`. These are not code coverage percentages.

The [programmable GUI](book-ch03-architecture-boundaries.html#tensor-calibration)
meets 11/14 named scenarios but none of its four owners meets every required
grade. The [installed model handoff](../reports/installed-optical-cold-resume-3106.md)
finished one study after all three apps quit; two earlier studies stopped at
5/6. A [separate installed recovery](../reports/installed-optical-cold-resume-3106.md#decision-only-recovery)
completed a missing decision after six saved trials with one new model
call and no new solves. Neither run qualifies rejection of a superseded
checkpoint or reconciliation of an uncertain write. Retrying the same Installer inspection
after a missing acknowledgement is a separate open scenario.
The [November 27 beam run](../reports/tensor-recalibration-20261127.md)
does not qualify an installed Lese journey. Generate the current queue:

```sh
make check-module-function-coverage-tensor
make check-test-coverage-posture
```

Open `tmp/module-function-coverage-tensor.html` for the offline map. Select a
cell to see why the current evidence does or does not meet its target.
Read [the weakness roadmap](weakness-roadmap.md) for priorities and
[testing and CI](testing-and-ci.md) for commands and evidence interpretation.
Open acceptance includes deployed Store account/download and installed GUI/PWDT
journeys, current native isolation/platform/performance acceptance, separately
published SDK deployment parity, external numerical correlation, authenticated
multi-host Mesh and durable/typed continuation. Local trace consistency,
SSH deployment and historical in-process ABI tests cannot close different scopes.

## History And Earlier Links

Historical prose is kept once, in the files below. Existing checkpoint headings
remain here so older links still lead to the matching record.

## Daji 3.7.1 Local Packaging

Historical scope: [open the retained record](daji-3.6-to-3.7-history.md#daji-371-local-packaging).

### Harmonic Assembly Source Follow-up

Historical scope: [open the retained record](daji-3.6-to-3.7-history.md#harmonic-assembly-source-follow-up).

### Harmonic Inertia Source Follow-up

Historical scope: [open the retained record](daji-3.6-to-3.7-history.md#harmonic-inertia-source-follow-up).

### Harmonic Residual Source Follow-up

Historical scope: [open the retained record](daji-3.6-to-3.7-history.md#harmonic-residual-source-follow-up).

### Workflow Source Follow-ups

Historical scope: [open the retained record](daji-3.6-to-3.7-history.md#workflow-source-follow-ups).

## Daji 3.7.0 Checkpoint

Historical scope: [open the retained record](daji-3.6-to-3.7-history.md#daji-370-checkpoint).

## Daji 3.6.0 Checkpoint

Historical scope: [open the retained record](daji-3.6-to-3.7-history.md#daji-360-checkpoint).

## Daji 3.5.0 Checkpoint

Historical scope: [open the retained record](daji-3.5-history.md#daji-350-checkpoint).

## Daji 3.4.7 Checkpoint

Historical scope: [open the retained record](daji-3.3-to-3.4-history.md#daji-347-checkpoint).

## Daji 3.4.5 Checkpoint

Historical scope: [open the retained record](daji-3.3-to-3.4-history.md#daji-345-checkpoint).

## Daji 3.4.4 Checkpoint (Historical)

Historical scope: [open the retained record](daji-3.3-to-3.4-history.md#daji-344-checkpoint-historical).

## Daji 3.4.3 Checkpoint (Historical)

Historical scope: [open the retained record](daji-3.3-to-3.4-history.md#daji-343-checkpoint-historical).

## Daji 3.4.2 Checkpoint (Historical)

Historical scope: [open the retained record](daji-3.3-to-3.4-history.md#daji-342-checkpoint-historical).

## Daji 3.4.1 Checkpoint (Historical)

Historical scope: [open the retained record](daji-3.3-to-3.4-history.md#daji-341-checkpoint-historical).

## Daji 3.4.0 Checkpoint (Historical)

Historical scope: [open the retained record](daji-3.3-to-3.4-history.md#daji-340-checkpoint-historical).

## Daji 3.3.0 Checkpoint (Historical)

Historical scope: [open the retained record](daji-3.3-to-3.4-history.md#daji-330-checkpoint-historical).

## What Changed

Daji succeeds the moxi 2.x development line. Version 3.0.0 aligns the product
brand, three independent desktop shells, Orchestra, Rust Agent and Engine,
Worker SDK, official Rust/Python/Elixir Headless SDKs, language packs,
installation contracts, update channels, and documentation.

This is a product-line transition, not a wholesale protocol version bump.
Existing TaskIR, workflow, dataset, material, and KCore schema identifiers stay
unchanged unless their contracts actually change.

## Early Daji Mainline

Early Daji is a hardening phase toward an agent-driven industrial research
system, not another broad feature-expansion phase. Industrial reliability is
the acceptance goal, not a status granted by the version number.

Research agents, including external AI callers, use the official Headless SDKs
to discover capabilities, propose bounded studies, submit work, observe results,
and prepare subsequent rounds. Rust Agents are separate execution processes:
they admit language-neutral tasks and run operators through their engines.
Neither role replaces the other, and neither may bypass caller-owned approval,
resource limits, or numerical quality gates.

The primary acceptance journey is:

1. Declare a research objective, constraints, metrics, and stopping budget.
2. Discover the installed runtime and validate a reproducible workflow.
3. Authorize and execute real operator tasks without a GUI prerequisite.
4. Observe progress and diagnose, cancel, or resume interrupted work safely.
5. Validate results before ranking candidates or admitting another round.
6. Export the research lineage and evidence for replay and human review.

Workbench remains first-class for modeling, inspection, intervention, and
review of the same backend state. PWDT automates the fixed GUI; it is not a
mandatory bridge for Headless SDK users. Orchestra and explicit direct/mesh
control paths keep their distinct, equally supported authority boundaries.

Prioritize blockers in this complete journey over isolated feature counts.
The [weakness roadmap](weakness-roadmap.md#priority-order) maps that work to
existing tensor coordinates and retained evidence. New physics or abstractions
should be added when they remove a demonstrated blocker, not to widen the
catalog alone.

## What Carries Forward

- Contract-driven mechanical, thermal, electromagnetic, acoustic, modal,
  transport, and bounded flow studies with explicitly different maturity.
- Serial and parallel operator workflows, typed datasets, provenance, and
  path-independent `.kcore` research exchange.
- Decoupled GUI, Orchestra, direct Agent, and offline mesh control paths.
- Rust-only Worker extensions, Rust/Python/Elixir Headless control SDKs, and
  frontend-owned PWDT automation as three distinct extension surfaces.
- Persisted research outcomes, bounded recovery, integrity-checked runtime
  installation, and native operational tooling.
- Thirty-locale local language packs shared by the product-owned UI surfaces.
- Retained scale, numerical, recovery, and usability evidence with original
  platform, version, and execution scope.

The detailed [moxi closeout](moxi-closeout.md) remains a historical record;
old evidence is not relabeled as a new Daji run.

## Readiness Boundary

A 3.0.0 version number does not certify every solver or every platform.
The coverage tensor and usability release gate remain authoritative.
Open external numerical correlation, installed-platform, recovery, and
GUI/PWDT parity coordinates must close through new retained evidence.

The planned public channel remains Reddit. This source transition does not
publish packages, create a signed tag, notarize desktop applications, or
authorize an automatic rollout. Download and apply still require the
configured source, artifact integrity, and explicit Installer policy.

## Version Cadence

The Daji line spans `3.0.0` through `3.20.9`: 21 minor positions and 10
patch positions per minor. No subsequent codename is declared.
The archived moxi stabilization window is not an active Daji restriction.

## Reading Path

- [Daji 3.0.0 release notes](daji-3.0.0.md)
- [HTML book](book.html)
- [Formal version policy](version-line.md)
- [Current architecture](current-architecture-map.md)
- [Weakness roadmap](weakness-roadmap.md)
- [Operator reliability](operator-reliability.md)
- [Headless SDKs](headless-sdks.md)
- [Worker / Operator SDK](operator-sdk.md)
- [Packaging and deployment](packaging-and-deployment.md)
- [Minimal industrial closure](minimal-industrial-closure.md)
