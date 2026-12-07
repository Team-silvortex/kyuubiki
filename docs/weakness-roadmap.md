# Weakness Roadmap For Daji 3.x

This document turns the current weak spots into a concrete roadmap for the
active `daji 3.x` product line.

It complements:

- [minimal-industrial-closure.md](minimal-industrial-closure.md)
- [commercial-readiness-2.0.md](commercial-readiness-2.0.md)
- [release-prep-1.9-to-1.20.md](release-prep-1.9-to-1.20.md)

## Roadmap Principle

The early Daji goal is to harden an agent-driven industrial research system,
not to maximize feature count.

The goal is to make the strongest current capabilities repeatable, explainable,
recoverable, and honest enough for selected early research and industrial
partners.

For the next laboratory visit, use the [five-week first pilot](lab-first-pilot.html):
one prototype decision, a blind physical comparison and an installed recovery
rehearsal. Its go/no-go decision does not change the global release gates.

Use the [early Daji mainline](current-line.md#early-daji-mainline) as the
acceptance journey. Research agents control work through the official Headless
SDKs; Rust Agents execute admitted tasks. GUI/PWDT, Headless control, and
Rust-only operator extensions remain distinct surfaces. No model output may
grant itself approval or substitute for numerical validation. [Large-model research transport](headless-model-artifact-identity.md#known-unfinished-boundaries) has [axial-bar scalar parity](axial-bar-input-normalization.md), [ten-route field graph parity](graph-entity-input-normalization.md), the [advection-diffusion service chain](advection-diffusion-service-chain.md) and [bounded native result readback](headless-result-artifact-readback.md); remaining solver normalization, parsed-result capacity and remote/cross-language numerical acceptance remain open. Byte identity alone does not qualify that journey.

## Near-term priority: people and agents using Workbench

For the 3.8.8 lab rehearsal, spend the next iteration on **human and AI ergonomics**.
Computational reliability is a release condition, not a competing feature queue: a wrong result,
lost units or a false convergence claim takes precedence over interface polish. Keep the existing
distributed execution and installation paths working; defer new Mesh topologies, store services
and additional deployment targets unless a pilot task actually needs them. This changes work order,
not the tensor scores or qualification requirements.

The first task is **reopening the intended project across Hub and Workbench**. The development
Hub now checks the attached bundle ID and requests selection in the local Workbench library.
The launcher alone cannot confirm success: the embedded editor has to read back the requested
ID. The [browser regression](../tests/integration/workbench-ui-project-handoff.test.mjs) covers
same-name projects, repeated opens and missing targets; its optional Leselang run independently
observes the editor. This is not a two-app installed acceptance. Workbench import still creates
a new library record, and a different import ID is not yet linked to its original archive.
Acceptance requires all of the following:

- For an existing linked project, Workbench reports the active project ID after selection.
  A person can identify the project on screen and automation can read that same identity.
  Opening it twice must not create a second library record.
- For a new or unlinked file, distinguish creating an editable library project from opening
  an existing one. Do not silently choose a same-name project or import a second copy. If
  file and library IDs differ, retain an explicit association rather than comparing names.
- A cancelled, missing or mismatched target leaves the previous selection intact. A launched
  window alone is never an “opened project” receipt.

Through 3.10.0, rehearse with automation, not a human acceptance deadline. Use one
two-thickness, three-load study across the three pillars: identify the project and case
in the UI, trace the run to its Agent and input, then check the displacement, units and
analytical comparison again after reopening. Three green component tests using unrelated
projects are not evidence of that handoff. Start with
`make test-lab-cantilever-rehearsal`: it checks the sealed Mac/Linux cases and reopens the
same Linux results in an isolated Workbench. This does not prove native Hub activation
or a fresh Agent deployment.

**After 3.10.0**, once the editable-project handoff above passes, use the
[unaided two-thickness task](lab-first-pilot.html#first-use) to find the first place a
person has to guess. A machine replay is not first-user evidence or a physical validation.

## Current Tensor Status

The module/function/evidence tensor is now the first navigation gate for this
roadmap. Run `make check-module-function-coverage-tensor` before claiming a
roadmap area is closed.

The active profile is `daji-3-7-hardening`; the book and package manifests target `3.8.8`. The sealed Workbench lab candidate remains `3.8.4`.
The [November 27 review](../reports/tensor-recalibration-20261127.md) replays
the six-case evidence archive and compares the same working tree before and
after registering the lab pilot. The [November 13 Store/native review](../reports/tensor-recalibration-20261113.md)
remains historical. The [version ledger](current-line.md#version-and-evidence-ledger)
keeps installation separate from source and SDK versions.

| Measure | Same-tree before review | November 27 calibration |
| --- | ---: | ---: |
| Required coordinates | 77 | 77 |
| Coordinates meeting every configured target | 48 (62.3%) | 47 (61.0%) |
| Structural gaps | 0 | 0 |
| Required-dimension presence gaps | 2 | 2 |
| Below-target or scope-incomplete coordinates | 29 | 30 |
| P0 coordinates at target | 32 / 55 | 31 / 55 |
| P1 coordinates at target | 16 / 22 | 16 / 22 |
| Dimension-score progress | 94.0% | 94.0% |
| Named scenarios at target | 33 / 77 | 34 / 82 |

The nominal cross-host beam run adds one verified claim; cold installation
identity, interruption recovery, non-developer project reopen and blind specimen
comparison remain open. Only Agent validation newly falls below target.
The 48 open scenarios overlap 30 coordinate gaps, including 24 P0.
Neither percentage is code coverage, supported physics or reliability;
the registry remains a reviewed subset. Release readiness remains `blocked`;
the external usability gate, targets and priority weights are unchanged.

The release-weighted queue now starts with `workbench-shell/validation`,
`sdk-headless/sdk_headless`, `runtime-engine-solver/validation`,
`runtime-installer/deployment_update`, then `runtime-protocol/sdk_operator`.
The two missing required dimensions remain protocol Worker-SDK security and
Workbench/Headless execution evidence. PWDT is not Headless: do not relabel
GUI automation or delete requirements to turn the score green.

| Workstream | Coordinates | Next acceptance boundary |
| --- | --- | --- |
| Real Store and installed flow | Workbench runtime API/security/validation; Installer Worker SDK | Deployed OIDC, consent/quota-safe download, real signed installation and matching GUI/WASM PWDT enable/deploy/run/recover. Local HTTPS fixtures do not close it. |
| Native packages and isolation | Agent deployment/Worker SDK/benchmark; Operator SDK | Native TLS across hosts, current installed Unix faults, Windows process trees, real Linux ARM64 and whole-call overhead. SSH and old resident-host ABI evidence remain separate. |
| Project package lifecycle | Installer Worker SDK; Orchestra workflow; Headless SDK | Portable bundle pins, controlled version replacement, authorized Orchestra admission and new API parity in separately distributed Rust/Python/Elixir packages. |
| Native LAN authorization | `runtime-agent-cli/security` | Authenticate peer/controller admission and recovery, revoke authority, preserve single-Orchestra versus offline Mesh exclusivity; cluster/store labels are not credentials. |
| Installed direct recovery | `workbench-shell/persistence_provenance`, `workbench-shell/validation` | Matching macOS shell/frontend/native journal plus real Agent, lost replies, App reopen, two-window cleanup and foreign-ledger rejection. |
| Physical Mesh and load | `runtime-agent-cli/runtime_api`, `runtime-agent-cli/benchmark` | Real authenticated multi-host partition/rejoin, owner-pinned recovery, sustained ingress/churn, tail latency and memory/descriptor bounds. |
| Durable native and typed workflow recovery | `runtime-agent-cli/solver_execution`, `orchestra-control-plane/workflow_composition` | Separate disposable host-power-loss tests from process kill; qualify installed typed continuation with remote Agent and default database policy. |
| Numerical production and cost | `runtime-engine-solver/validation`, `runtime-engine-solver/solver_execution`, `runtime-engine-solver/benchmark` | Keep modal physical publication, multimode, independent reassembly, cumulative budgets and real Agent/SDK studies open; candidate experiments are not production qualification. |
| SDK and protocol | `sdk-headless/sdk_headless`, `runtime-protocol/sdk_operator`, `workbench-shell/sdk_headless` | Installed Python/Elixir studies and exact protocol security/execution evidence, without conflating Worker SDK, Headless and PWDT. |
| Data and platform closure | Installer/Orchestra persistence and deployment; desktop product surfaces | Revision-two PostgreSQL replay, consistent generation restore, compatibility-gated activation and Windows installed journeys retain their original targets. |

When work on the Store/native track resumes, first qualify native TLS deployment and
whole-call isolation cost on owned source services, then installed GUI/PWDT and
published SDK deployment parity. Real account/download acceptance requires public
CA/client/signing handoff and authorized test-account cases from the backend,
not Agent credentials or new Store execution authority. This practical sequence
does not alter the release weights or erase recovery/numerical/platform work.

The Store/native evidence registry is
`config/architecture/module-function-coverage-evidence/current-store-native-qualification-scopes.json`;
its named acceptance requirements are in the sibling
`current-store-native-qualification-requirements.json`. Both load through the tensor
include list; splitting the files does not change claim IDs or qualification grades.
Existing general, solver and recovery registries remain active. The JSON report
contains dimension grades, exact-scope gaps and the full release planning queue; the
[HTML chapter](book-ch03-architecture-boundaries.html#tensor-calibration) explains
their limits. The [October 16 record](../reports/tensor-recalibration-20261016.md)
and dated follow-ups below retain their historical counts, not current status.

### Modal Request-Reassembly Follow-Up

The October 4 public reassembly run found real acceptance changes after node
renumbering. A bounded horizontal paired-bending single-mode path now assembles
in geometric internal order and restores shapes, input and free coordinates
to the original request. It does not change Engine ownership, numerical gates,
the candidate portfolio or retry budgets. Axial, mixed-restraint, inclined,
multimode, 3D and larger routes remain unchanged.

Twenty-seven physical regression fixtures execute four request layouts through
owned and borrowed Solver entrypoints: 216 runs, 144 accepted, 48 normalized
rejections and 24 physical rejections, with independently reassembled JSON
readback. Late restoration cancellation and fresh replay are covered, as are
two additional local Rust Headless plan-to-Engine tests. The six graded/layered
128-segment production cases still reject. This is verified bounded reassembly,
not qualified general recovery, complete-pipeline cost or an actual remote
Agent/installed SDK study. The reassembly scenario remains below its qualified
target, and 58/77 coordinate and 10/32 scenario target counts do not change.
See [the production correction record](../reports/modal-request-reassembly-reliability-20261004.md).

### Banded Modal Candidate Follow-Up

The subsequent October 4 comparison recovers all six retained 128-element
graded/layered fixtures in a separate test-only candidate pipeline. Four wide
bandwidth-three inverse iterations propose a direction before the existing
bounded normalized and physical discrete portfolios. Frozen roots, strict unit
norm and independent physical JSON residuals still apply. The previously
blocked graded-large candidate now has residual `3.961311840787512e-9`.

All 24 nearest-rounded wide directions still fail; high precision alone is not
an accepted result. Twenty-four amplitude/sign controls retain checked bits
and counts, while known-solution, invalid-range, four-step budget, final fault
and cancellation/replay checks pass. No production route changes: actual public
Solver calls still reject all six inputs. The existing candidate research scope
now binds this separate verified result without closing any qualified production
scope. Complete-pipeline budgeting, rebuilt candidate requests and actual
Agent/Headless journeys remain next. See
[the six-fixture candidate record](../reports/modal-banded-inverse-candidate-reliability-20261004.md).

The [separate borrowed-initializer cost campaign](../reports/modal-banded-inverse-pipeline-cost-20261004.md)
retains six isolated optimized processes and exact fresh replays. No dense
initializer copy or direction history remains; actual verification callbacks
are counted instead of duplicate nested checkpoints. The hardest chain still
uses six grid factors and 23 certificates, reserving 2,018,181,120 grid visits
before other work. Local candidate cost is measured, but complete production
budgets remain open; no larger cap or additional runtime retries are enabled.
Existing claim and target counts are unchanged.

The [lower-cap ranked-policy comparison](../reports/modal-banded-ranked-policy-cost-20261004.md)
then retains all six candidate successes with at most two fits and thirteen
certificates per stage. Maximum chain factors drop from six to four and grid
reservation from 2,018,181,120 to 1,347,092,480 visits. Graded-large improves
from six fits to two; layered-tiny regresses from two to four. Paired timings
retain that regression and its long tail, not a universal speedup claim.
Strict norm/residual gates, final faults/cancellation and fresh exact replays
remain checked. This is still test-only; production budget scopes stay open.

The [checked-order physical handoff](../reports/modal-banded-checked-order-handoff-20261004.md)
then avoids repeating a rejected strategy on layered-tiny, reducing its observed
chain from four fits/sixteen certificates to three/twelve with identical output.
The physical stage has one fit/seven certificates at most and fails on rejection,
fault or cancellation without retry. Internal success is not physical admission.
The summed grid cap is 1,011,548,160 visits, still not a complete production budget.

The [fresh request/material boundary campaign](../reports/modal-banded-handoff-request-reassembly-20261004.md)
now verifies 24 rebuilt numbering layouts and sixteen of eighteen material
changes. The two tiny-layer density-times-four cases reject even the separate
full physical portfolio. Preserve these counterexamples and healthy replay;
investigate physical candidate representation before any production admission.
Private harness restoration does not close general reassembly or whole budgets.
Reference-only baseline directions pass both changed physical operators/readbacks
near 8.59e-9; they never seed searches or count as recovery. This establishes
admissible directions for the counterexamples, not a runtime construction.

The [cold inward-chart candidate](../reports/modal-material-inward-chart-reliability-20261004.md)
constructs passing shapes for both counterexamples without reference seeds or
extra physical fits: 24 material inputs, 52 fresh readbacks, eighteen relation
checks and real final fault/cancellation replay. One step toward zero selects
the anchor before its sole fit; original failures remain asserted separately.
The original layered-tiny residual margin regresses, so broader unseen-request
selection is still needed. Three-fit/twenty-check grid caps do not close complete
production work, arbitrary topology, multimode, Agent or Headless qualification.

The [36-input holdout comparison](../reports/modal-material-holdout-reliability-20261004.md)
retains the same 31 successes for both charts, plus four internal three-layer
failures and one unequal-length physical failure. Inward margins improve in
16 pairs and regress in 15, ruling out universal replacement. Prioritize the
internal construction failures next; retain strict gates, actual failed-fit
receipts and final-publication cancellation/fresh-replay boundaries.

The [internal chart follow-up](../reports/modal-internal-chart-construction-reliability-20261004.md)
recovers the three-layer 100-member tiny input but regresses an unequal-length
large input; each cold policy still passes 31 of 36. The 204 isolated diagnoses
retain three unresolved 128-member internal cases and six wide preparation
faults. The [wide range follow-up](../reports/modal-wide-givens-range-reliability-20261004.md)
distinguishes overwritten tails from retained fill-in without weakening guards.
Givens relocates difficult-input faults and gains three/loses five normalized
fixed-order acceptances in 144 isolated routes, with zero physical publications.
Prioritize bounded quantized construction that preserves old successes, not
recipe dispatch, extra runtime retries or tolerance relaxation.

The [banded finite-box](../reports/modal-banded-grid-construction-reliability-20261004.md)
and [rounded-beam](../reports/modal-amplitude-rounded-beam-reliability-20261004.md)
retain hard failures. The [joint experiment](../reports/modal-physical-first-joint-reliability-20261005.md)
adds a gate absent from the old contract; [coupled two-stage selection](../reports/modal-coupled-shape-selection-reliability-20261005.md)
gains one but loses two old successes. The [legacy-first follow-up](../reports/modal-legacy-first-hybrid-reliability-20261005.md)
keeps the old internal policy and reuses one physical factor: all 37 old JSON
outputs and counts match exactly, plus one new tiny unequal-length success.
The [breadth follow-up](../reports/modal-breadth-iteration-reliability-20261005.md)
then retains all 38 outputs and gains a tiny ThreeLayers readback: 39 of 42 pass.
The [bounded lattice follow-up](../reports/modal-bounded-lattice-reliability-20261005.md)
adds two alternate readbacks on an already recovered input, not new coverage. Three failures remain; keep norm, actual-final, bounded-stop and recovery gates before promotion.

### First Product-Recovery Follow-Up

The September 13 execution follow-up fixes a real Installer declarative-action
race: duplicate Bootstrap and competing service actions could run concurrently.
One in-flight owner now rejects overlap without queueing writes, preserves the
last successful action through failure, and permits an explicit retry. Sidebar
navigation remains usable; cleanup preserves prerequisite-disabled controls.
Six focused lifecycle cases and the isolated Chromium/mock-IPC journey cover
overlap, reentrant dispatch, synchronous/asynchronous failure and retry.

The broader GUI campaign also corrects a stale Workbench checkpoint fixture:
the existing-model save is one atomic version request, not PATCH followed by
POST. The test still verifies one model, two immutable versions, updated names,
changed geometry and exported current-version identity. Isolated HTTP preview
shutdown now closes unfinished browser connections rather than waiting for a
socket timeout. The native report retains required TAP pass lines even when
they fall beyond the bounded log excerpt; a subtest title alone is not proof.
Failed-test excerpts are retained separately. The UI contract limits concurrent
test files to two, rather than starting one Next/WebView fixture per available
CPU; this bounds local resource pressure without dropping test cases.

Current retention is
`releases/usability-evidence/current/desktop-ui-validation.json`; the Make
and usability probes verify that report, while historical claims keep their
original reports. `installer-declarative-mock-ipc-recovery` is deliberately
`partial` product evidence. It does not promote the full product coordinate:
startup/delegated remote actions, cross-window ownership, native post-commit
response loss and installed platform journeys still need separate proof.
The usability gate baseline and target now follow the current minor line;
`release_claim_allowed` remains false and no open release subtier was removed.
After inventory changes, regenerate with `make qualify-desktop-ui-validation
OUTPUT=releases/usability-evidence/current/desktop-ui-validation.json`.
An older report cannot qualify a larger test manifest just by changing its summary.
See the [book follow-up](book-ch03-architecture-boundaries.html#product-recovery-follow-up).

The [Installer fleet regression](../tests/integration/desktop-installer-action-recovery.test.mjs)
now also covers a registry reorder between displaying a card and dispatching a probe.
On the isolated native-command bridge, both the probe and its receipt stay with the
displayed target; changed, removed or ambiguous targets receive no command.
A failed mesh preflight stops that node before startup, while a healthy sibling continues.
Explicit retry resumes the failed node at preflight. A successful remote action whose
receipt cannot be saved is held for review rather than replayed by the retry button.
These are UI/bridge checks, not SSH or installed-fleet qualification.

Next checks, in order: certificate assignment and clearing against a reordered registry;
two Installer windows writing the same registry generation; and a real Agent restart
between stage completion and durable acknowledgement. The registry still accepts a
whole-list write without a revision precondition, so a fresh read is not a concurrency guarantee.

### macOS-First Native Follow-Up

Windows work is deferred for now, not removed from the obligations above.
The installed macOS follow-up rebuilt and installed all three independent App
bundles, updated the sealed frontend, and kept the existing database in place.
Actual Installer Stop all / Start local actions controlled the four managed
services. PWDT in WKWebView rejected an offline save, retained the unsaved 3D
draft, then saved it once after recovery and completed a real Rust-agent solve.
Independent API checks found exactly two versions and verified the retained
geometry, latest pointer, job binding and analytical displacement/force oracle.

The shared checkpoint retry code also now snapshots request identity with its
payload and checks authority again at dispatch. Three new unit cases reproduced
the pre-fix races. Final source checks passed: 13 checkpoint unit cases, 958
workflow unit cases, 10 checkpoint browser cases, type checking and production
build. The two new browser cases verify that simultaneous catalog/history read
failures after commit are recovered with no checkpoint POSTs. These mock cases
are not the installed native failure evidence.

At that follow-up, the tensor bound `macos-installed-pwdt-service-outage-recovery`
at `verified`, not `qualified`. Dimension-presence gaps fell from 5 to 4;
61/77 coordinates met every target, 16 remained open, including 11 P0
coordinates, and the named requirements remained 6/20 met. These are historical
counts; the current recalibration is above. The offline save was rejected before
transport: native interrupted writes, post-commit response loss and automatic
request-key recovery after WebView closure were still open at that step; the two
follow-ups below add narrower verified evidence. No release claim
or broad GUI reliability percentage is implied. See the
[native acceptance and limits](acceptance-immersive-modeling.html#macos-service-recovery).

### macOS Post-Commit Response Recovery

The next macOS follow-up now covers post-commit response loss in an installed
WKWebView, not just an offline guard. A bounded Rust loopback proxy observed real
201 commits, then stalled a version body or dropped a new-model response.
Explicit retries reused both automatic keys and returned the original receipts:
two models, three versions, five POSTs, three distinct keys, zero duplicate
versions. A real Rust-agent solve of the recovered fork passed its analytical
oracle. The original API override was restored and the test proxy stopped.

This exposed and fixed a shared API-client bug: the request timeout and caller
cancellation ended at headers instead of after body consumption; JSON transport
errors could also be swallowed as empty successes. Ten new lifecycle cases
reproduced eight failures before the fix. Verification: 968 workflow unit tests,
10 checkpoint browser tests, 8 Rust fixture tests, type checking and production
build passed. The installed static frontend was updated without changing the
database or adding production fault hooks. See the
[response-fault acceptance](acceptance-immersive-modeling.html#macos-response-fault).

`macos-installed-pwdt-postcommit-response-recovery` remains `verified`; the
broader requirement is still not `qualified`. Native mid-transaction failure,
hard power loss and sustained fault stress remain open. Automatic keys after
WebView closure are addressed by the following bounded native round.

### macOS App-Exit Receipt Recovery

Automatic save identities now reserve a native Rust journal entry before any
checkpoint transport. The dedicated IPC accepts only six metadata fields and
list/reserve/conditional-remove operations; it never accepts arbitrary paths or
commands. Capacity is 64 entries / 64 KiB, plus one atomic staging file and a lock.
Normal browser mode uses IndexedDB. The desktop path never silently falls back
when its host is absent, and no WebView privacy setting was changed.

Installed macOS acceptance injected a committed version-body stall and a dropped
Save As response, then fully exited Workbench and opened a different process.
Both automatic request IDs survived. The Library panel checked and opened the
confirmed version; PWDT checked, opened and acknowledged both records. Recovery
sent zero checkpoint POSTs: two new models, three versions, no duplicates. The
recovered fork completed a real Rust-agent solve with the analytical oracle.
The proxy routing override was explicitly rebound to the same authority after
restart and removed afterward; it is not part of the metadata journal.

Verification passed 980 workflow unit cases, 15 browser cases, 17 bridge/shell
cases, 12 SQLite and 11 memory checkpoint cases. Desktop-runtime passed 71 cases
(including seven native-journal cases); one existing manual test was ignored.
The initial concurrent browser run hung during teardown; the serial rerun passed,
but that harness flake is not diagnosed. Native receipts and limits are retained
in the [App-exit acceptance](acceptance-immersive-modeling.html#macos-checkpoint-reopen).

`macos-installed-pwdt-checkpoint-reopen-recovery` is `verified`, not `qualified`.
Unknown receipts remain pending; this is not an unsaved-draft archive, hard-power-
loss guarantee, cross-window writer qualification or sustained fault campaign.
The 6/20 named qualification requirements remain unchanged; Windows is deferred.

### Retained Qualification History

The following progress records describe their original runs and the earlier
promotion policy. They preserve useful evidence, but are not fresh runs and do
not override the v5 queue above. A prior coordinate-level promotion is no longer
sufficient when a required dimension or explicit scenario is still open.

The earlier Agent, Engine, and verification benchmark qualification remains
valid. The native current-line route executes a
10k Engine solve three times under a release build, serializes the 49-route
direct-FEM manifest 1000 times, and exercises both Protocol hot paths 1000
times. The retained remote archive covers all 19
expected 500k cases and all 39 expected 1M cases across six matrices, with every
1M case meeting the one-million-node threshold. It also records 117 retained
runs and classifies all 10 historical failures as resolved by later success.
The direct-mesh baseline contributes three repeated Agent journeys and six
subtest samples through the current native comparator. Current-line evidence
lives at `releases/usability-evidence/2.15.0/benchmark-qualification.json` and
is checked by `make check-benchmark-qualification`. Its contract inherits and
revalidates the retained 500k/1M scale archive from the earlier qualification,
so a clean checkout does not depend on an untracked `tmp/` index. Historical
scale numbers remain tied to their prior Linux hosts; the report explicitly
does not make a hardware-independent performance guarantee.

The required Headless and Protocol benchmark coordinates now use scoped
current-line runs rather than inheriting Engine scale numbers. Orchestra has a
separate native-controlled qualification at
`releases/usability-evidence/2.15.0/orchestra-benchmark-qualification.json`.
It binds the Elixir workload sources by SHA-256, enforces catastrophic-regression
ceilings, compares timing-independent semantics across three rounds, and is
rechecked by `make check-orchestra-benchmark-qualification`. Focused Operator
SDK latency measurement remains useful follow-up work, but it is not a required
benchmark coordinate in the current Daji release profile.

The Agent portion of `upgrade_and_rollback` now has fresh operational evidence.
The native controller builds distinct debug and release payloads on the remote
Linux qualification host, delegates installation and activation to Installer,
runs the Agent before and after the update, rolls back, runs it again, verifies
the original SHA-256 payload was restored, retains the report, and removes the
managed run root. The semantic validator intentionally rejects the older
`2.12.6` remote report because its rollback version and payload digest disagree.
The accepted evidence is
`releases/usability-evidence/2.14.3/agent-update-operational-qualification.json`
and is rechecked by `make check-agent-update-operational-qualification`. The
parent release tier remains open until packaged desktop update rollback is
proven across the remaining required platforms.

The Runtime payload portion now also has remote Linux operational evidence.
Installer seals distinct Debug and Release native payloads, installs them into
an isolated immutable store, executes all three declared service entries during
initial install, upgrade, and rollback, and verifies that the rollback content
digest exactly restores the first payload. Runtime activation now uses a
managed update lock and monotonic history-derived generations rather than wall
clock values. The accepted report is
`releases/usability-evidence/2.14.3/runtime-payload-operational-qualification.json`
and is rechecked by `make check-runtime-payload-operational-qualification`.
This closes only `upgrade_and_rollback/runtime-payload-remote-linux`; packaged
desktop update and rollback are tracked by their own platform qualifications.

The coordinated fleet portion now has retained remote Linux evidence as well.
Installer applies one Runtime payload and two Agent packages as a single
aligned-version transaction. It rejects aliased or overlapping component
stores, serializes controllers with a fleet-level lock, injects a failure before
the second Agent switch, compensates the Runtime and first Agent, executes every
component after compensation, completes a clean upgrade, and then rolls the
entire fleet back.
The Release-built Installer keeps repeated SHA-256 verification fast, and the
successful qualification removes its 451 MB temporary payload tree before the
small report is retained. Evidence lives at
`releases/usability-evidence/2.17.0/fleet-update-operational-qualification.json`
and is rechecked by
`./scripts/kyuubiki check-fleet-update-operational-qualification --verify-report releases/usability-evidence/2.17.0/fleet-update-operational-qualification.json --require-remote-linux`.
This closes `upgrade_and_rollback/installer-managed-fleet-remote-linux`, not the
parent tier: packaged desktop rollback still requires every target platform.

Live workload continuity during Agent replacement now has its own retained
remote Linux qualification. Each Rust Agent exposes a fenced admission lifecycle
with an exact active-execution count and immutable process-instance identity.
Lifecycle mutation is fail-closed to an operating-system-confirmed loopback
peer; remote callers may inspect state but cannot drain or resume an Agent over
the unauthenticated solver socket. Installer therefore executes the replacement
controller on the target host through the managed SSH boundary.
Installer drains one of two Agents to quiescence, replaces its binary, requires
a new accepting process identity, and repeats for the peer. During both
replacement windows the other Agent completes a real bar solve; initial and
final probes prove the complete two-node fleet remains executable. The run also
requires changed payload digests and removes its isolated remote work root.
Evidence lives at
`releases/usability-evidence/2.17.0/agent-rolling-replacement-operational-qualification.json`
and is rechecked by
`./scripts/kyuubiki check-agent-rolling-replacement-operational-qualification --verify-report releases/usability-evidence/2.17.0/agent-rolling-replacement-operational-qualification.json --require-remote-linux`.
This closes only
`upgrade_and_rollback/live-agent-rolling-replacement-remote-linux`; the parent
upgrade tier remains open until packaged desktop update and rollback are proven
on Windows as well.

The packaged desktop set now has its first operational update/rollback tier on
macOS. Installer hashes every file in Hub, Installer, and Workbench, stores the
three shells as one immutable versioned unit, records monotonic atomic
activations, rejects content drift and unmanaged files, and rolls back to the
exact original aggregate and component digests. The host qualification makes
two differently marked and ad-hoc re-signed variants from the current release
bundles, then launches all three shells after initial install, upgrade, and
rollback. All nine boot-receipt probes pass, and the isolated store, staging
tree, update lock, and GUI processes are removed afterward. Evidence lives at
`releases/usability-evidence/2.17.0/desktop-bundle-update-operational-qualification.json`
and is rechecked by
`./scripts/kyuubiki check-desktop-bundle-update-operational-qualification --verify-report releases/usability-evidence/2.17.0/desktop-bundle-update-operational-qualification.json --require-platform macos`.
The `2.16.9` and `2.17.0` labels identify the two qualification package
generations; both contain the current `2.17.0` runtime, so this proves package
switching and exact rollback rather than historical binary compatibility.

The same protocol now has physical Ubuntu evidence. Installer stages the three
installed `2.19.0` binaries from `/usr/bin` into two content-distinct package
generations, performs an atomic `2.18.9 -> 2.19.0 -> 2.18.9` activation journey,
and launches Hub, Installer, and Workbench under isolated D-Bus/Xvfb sessions
after every transition. All nine WebView receipts and fourteen semantic checks
pass, the original aggregate and component digests are restored, and the run
leaves no managed store, staging tree, lock, or GUI process behind. Evidence
lives at
`releases/usability-evidence/2.19.0/linux-desktop-bundle-update-operational-qualification.json`
and is rechecked with `--require-platform linux`. This closes both
`upgrade_and_rollback/packaged-desktop-set-macos` and
`upgrade_and_rollback/packaged-desktop-set-linux`; Windows remains open.

Physical Linux host loss now has a separate two-phase operational qualification.
The native `prepare` phase installs and activates a sealed Agent through
Installer, executes the complete solver/tamper/recovery probe, starts a
loopback-only sentinel, and commits a digest-bound intent with file and directory
sync. After a real physical reboot, `resume` requires a changed Linux boot ID on
the same machine, proves the old process and port disappeared, verifies the
installed payload digest, and repeats the numerical and watchdog checks. The
retained report passes all thirteen checks and removes the managed state root
with zero residue. Evidence lives at
`releases/usability-evidence/2.19.0/linux-host-power-loss-operational-qualification.json`
and is rechecked by `make check-linux-host-power-loss-qualification`. This
closes `fault_injection_and_recovery/full-host-power-loss`; installed recovery
on the remaining supported platforms is still open.

The first Installer-managed end-to-end runtime subtier is now operational on
remote Linux. A sealed installed payload starts Orchestra and two Rust Agents
without loading the frontend; an installed Rust Headless client submits a real
bar solve, observes `rust-agent-rpc` dispatch, and verifies displacement and
stress. The completed result survives two managed restarts, including one after
the synchronized source tree is removed. The qualification is now generated by
the native `qualify-installed-runtime-operational-remote` command rather than
manual `tmp` captures; it verifies installed component hashes against the sealed
payload before execution. Shutdown closes every qualification port, removes
managed PID files and the remote experiment root, and leaves zero residue. The
production OTP release is also compiled on the pinned Linux Elixir `1.20.1`
toolchain with warnings treated as errors, preventing type-analysis drift from
being normalized into retained evidence. The
sanitized current-line evidence is retained at
`releases/usability-evidence/2.19.0/installed-runtime-operational-qualification.json`
and is rechecked by
`make check-installed-runtime-operational-qualification`.

The same contract is now platform-parameterized without weakening the retained
Linux identity. `qualify-installed-runtime-operational-macos` builds a native
macOS/aarch64 payload and production OTP release, installs and activates it in
an isolated application-support root, and repeats the source-detached solve and
two-restart result-retention journey. Its sanitized 12/12 report is retained at
`releases/usability-evidence/2.19.0/macos-installed-runtime-operational-qualification.json`
and rechecked by `make check-installed-runtime-macos-operational-qualification`.
This closes both `remote_agent_orchestra_round_trip/installer-managed-linux`
and `remote_agent_orchestra_round_trip/installed-macos`; installed Windows
operation remains open. It does not close macOS power-loss recovery, which is a
separate failure boundary.

The physical-Linux installed recovery subtier is now operational rather than a
design note. `qualify-installed-runtime-power-loss-remote` provisions the same
sealed production Runtime, removes its source tree, completes a real Headless
solve, and durably binds the job result, three live process identities, ports,
machine identity, boot identity, and payload digests. A real host reboot then
interrupts all three processes; `resume` proves a changed boot ID on the same
machine, restarts only from the installed payload, and retrieves the exact job
with stable displacement and stress. Payload file-set checks run after both the
pre-reboot and recovered workloads, and cleanup leaves no process, port, PID,
session, or remote-root residue. The sanitized 16/16 report is retained at
`releases/usability-evidence/2.19.0/installed-runtime-power-loss-operational-qualification.json`.
This promotes the Linux tensor cells to `proven/operational` and closes
`fault_injection_and_recovery/installed-linux`; the platform-specific
`fault_injection_and_recovery/installed-macos` and
`fault_injection_and_recovery/installed-windows` subtiers remain open.

Installer-managed capacity scheduling now has independent remote Linux
operational evidence. The native runner seals one Release Agent package, installs
it into two isolated stores, and starts capacities 3 and 1. Orchestra's
`least_utilized_capacity_v1` admission produces the exact 3:1 lease
distribution, emits per-decision utilization metadata, and executes the same
closed-form bar solve on both Agents. The runner then stops the high-capacity
process: Orchestra records a machine-readable unavailable-process receipt,
falls back to the low Agent, honors cooldown, observes a changed process identity
after restart, and resumes high-capacity scheduling. Every process, port, install
root, and remote run directory is removed. Sanitized evidence is retained at
`releases/usability-evidence/2.19.0/fleet-scheduling-operational-qualification.json`
and rechecked by
`make check-fleet-scheduling-operational-qualification`. This closes
`remote_agent_orchestra_round_trip/fleet-scheduling` only. The two Agents share
one remote physical host, so that report alone does not prove multi-host package
acquisition.

Multi-host package acquisition now has separate operational evidence. A real
Elixir Orchestra on macOS owns the only Linux operator package copy and submits
two concrete TaskIRs to an Installer-managed release Agent on physical Linux.
Both tasks independently resolve, download, integrity-check, dynamically execute,
and immediately evict the package; the second task therefore proves refetch
rather than cache reuse. The package uses `kyuubiki.operator-json-c/v1`, so host
and plugin exchange JSON bytes rather than Rust values even though their locked
dependency versions differ. The remote build artifact is removed before Agent
startup, every final package count is zero, and all ports, processes, credentials,
and managed roots are cleaned. Sanitized evidence is retained at
`releases/usability-evidence/2.19.0/operator-package-acquisition-operational-qualification.json`
and rechecked by
`make check-operator-package-acquisition-operational-qualification`. This closes
`remote_agent_orchestra_round_trip/multi-host-package-acquisition`; installed
macOS and Windows round trips remain open.

Agent control-link recovery is now explicit rather than silent. The Rust Agent
records registration and heartbeat attempts through the shared
`kyuubiki.agent-control-link/v1` contract, reports only sanitized failure codes,
falls back from a failed heartbeat to full registration, and uses bounded
exponential retry without delaying shutdown for an entire backoff window.
Orchestra retains the latest link snapshot and summarizes link states in its
registry diagnostics. A native TCP fault-injection test proves
register -> rejected heartbeat -> re-register -> clean unregister, while the
Orchestra registry test proves the degraded-to-registered diagnostic
transition. This is local verified recovery evidence; the parent remote tier
now also has native two-physical-host operational evidence. The qualification
builds an isolated Release Agent on remote Linux, starts a protected in-memory
Orchestra on macOS, observes registered and heartbeat state, kills Orchestra,
proves that the same Agent process reports a sanitized degraded state, recreates
Orchestra on the same endpoint, and requires registration count growth before
accepting recovery. The retained run moved from registration count 1 to 2,
continued heartbeat progress, closed every qualification port, removed both
secret files and the managed remote root, and retained no host identity or
address. Evidence lives at
`releases/usability-evidence/2.14.7/agent-control-link-operational-qualification.json`
and is rechecked by `make check-agent-control-link-operational-qualification`.
This closes control-link network-loss/rejoin, not Installer-managed package
acquisition or installed operation on every supported platform. In-flight
process-loss recovery now has its own independent two-host
operational qualification rather than being inferred from this link test. That
qualification uses a visible, default-disabled, exact-job execution barrier,
requires the remote watchdog to show the job active, then kills the remote Rust
Agent before result commit. It proves idempotent fallback execution,
checkpoint-required replay blocking, checkpoint-authorized continuation, three
same-endpoint rejoins, follow-up closed-form solves, and zero residue. Evidence
lives at
`releases/usability-evidence/2.14.8/distributed-task-recovery-operational-qualification.json`
and is rechecked by
`make check-distributed-task-recovery-operational-qualification`. Shared
PostgreSQL Orchestra process-crash takeover is now independently retained for
both source runtime and a source-detached Installer-managed Linux production
release. Network-partition fencing now has separate physical-database evidence:
the owner remains alive but loses only its database tunnel, fails closed, the
standby takes token 2, and the former owner rejects writes after rejoining.
Long-running workflow takeover is now independently operational as well. An
exact remote Agent barrier holds generation-one work while the active Orchestra
is lost: idempotent work is claimed as generation two, dispatches exactly
twice, and commits one verified result; uncheckpointed `checkpoint_required`
work remains generation one, is blocked without redispatch, and ignores the
orphan completion. Both former owners rejoin as standby and the retained run
leaves no managed process, port, tunnel, database, or work-root residue.
Evidence lives at
`releases/usability-evidence/2.18.3/orchestra-long-workflow-takeover-operational-qualification.json`
and is rechecked by
`make check-orchestra-long-workflow-takeover-operational-qualification`. This
closes that subtier. The `moxi 2.19.0` macOS desktop set has now been rebuilt,
atomically installed into `/Applications`, and qualified through three
interactive startup receipts; current evidence lives at
`releases/usability-evidence/2.19.0/macos-installed-desktop-smoke.json`. The
Linux desktop set has also been rebuilt, upgraded through Installer-managed
Ubuntu packages, and qualified through three real WebView startup receipts;
its current evidence lives at
`releases/usability-evidence/2.19.0/linux-installed-desktop-smoke.json`. The
gate now carries five explicit open release subtiers. Historical `2.18.3`
reports remain evidence for their source state rather than current-package
proof. Ordinary installed macOS operation is closed; macOS installed reboot and
the remaining Windows package, operation, recovery, and update cells stay open.
Persisted in-flight workflow state now has a
separate local qualification: a digest-bound execution envelope survives a
complete OTP application stop/start, a fresh session claims a higher
generation, stale writers are fenced, idempotent work resumes, uncheckpointed
side effects stop, and tampered envelopes fail closed. Runner loss and missing
Task Supervisor paths are also injected. This remains application-level
SQLite evidence, not host-loss or HA-database operational proof. The earlier
control-link probe also
exposed and fixed an HTTP write-half-close incompatibility with Cowboy; a
native regression requires the Agent to keep the request connection open until
the response arrives.

The former P0 runtime API tie now meets its `verified` target. The current-line
protocol report executes 101 tests, proves 56 advertised methods have 56 unique
wire round trips, rejects unknown methods and malformed envelope states, and
retains TaskIR tamper rejection. The Headless report executes 271 tests across
Python, Elixir, and Rust, including real loopback workflow and operator-task
routes plus 14 cross-language failure-parity cases. Both reports are retained
under `releases/usability-evidence/2.15.0/` and are revalidated together by
`make check-runtime-api-verification`. This is local current-line verification,
not installed-package, remote-host, or cross-platform operational proof.

The persistence/provenance P0 cluster now meets its local targets across six
modules. Installer and Workbench guarded mutations share a SHA-256 chained
ledger that rejects tamper before side effects and records both successful and
failed actions. Engine solver results bind canonical JSON content to a SHA-256
digest, expected operator identity, and result type; Headless operator tasks
verify summary, execution preview, and retained lineage as one fail-closed
profile. Orchestra still recovers verified generations and fenced in-flight
workflows, while native Installer retains atomic journal resume and tamper
rejection. Seven suites repeat twice with all 14 suite rounds and 28 assertions
passing in
`releases/usability-evidence/2.15.0/persistence-provenance-qualification.json`.
Engine, Headless, and Workbench are claimed only at `verified`; this local
evidence does not imply remote database durability, installed cross-platform
operation, or multi-host recovery.

The former first coordinate, `sdk-headless / sdk_headless`, now meets its
`operational` target. Its remote Linux qualification installs the release Rust
Headless tools with Cargo into an isolated prefix, records both binary digests,
deletes the synchronized source tree, and executes with an empty isolated
runtime `PATH`. The installed tools discover 35 templates; initialize,
validate, render, and execute a three-step Headless workflow; run a three-
candidate heat-spreader study through native real solver kernels without mock
or fallback; reject a missing workflow before execution; and validate the
original workflow again after failure. The managed remote root is removed with
zero residue, and the retained report contains no host identity or absolute
path. The installed package identifies itself as shipping version `2.7.0`; the
qualification belongs to the current `2.14.1` development evidence line and is
retained at
`releases/usability-evidence/2.14.1/headless-sdk-operational-qualification.json`.
Python and Elixir parity remain supported by the separate 263-test qualified
suite; this Rust installation evidence does not claim registry-installed
operation for those languages.

The former first coordinate, `orchestra-control-plane / workflow_composition`,
now meets its `operational` target. Its remote Linux qualification executes the
orchestrated and offline-mesh paths, proves a 23-node heat-to-thermo workflow
across two registered Agents, retains the completed result across an Orchestra
restart, rejects unauthorized and malformed submissions without creating jobs,
rejects tampered Agent TaskIR, recovers execution, verifies process-loss replay
policy, and closes all qualification ports without residue. The retained report
contains no host identity or absolute path and lives at
`releases/usability-evidence/2.14.1/orchestra-workflow-operational-qualification.json`.

The former tied coordinate, `workbench-shell / workflow_composition`, now meets
its `qualified` target alongside `workbench-shell / validation`. Its native
qualification repeats 38 PWDT control-plane tests, one three-viewport browser
layout regression, and two isolated real-Next workflow journeys twice. All 82
test executions pass with stable semantic digests across rounds. The browser
journey proves catalog discovery, builder entry, operator insertion, draft
storage, submission, polling, completed result rendering, and fail-closed
invalid JSON with zero backend submissions. Across the three suites, 18
acceptance assertions and five explicit rejection boundaries are retained in
`releases/usability-evidence/2.14.0/workbench-validation-qualification.json`.
This local qualification does not imply installed-package or cross-platform
operational proof.

The former first coordinate, `contracts / validation`, now meets its
`qualified` target. Its native qualification repeats 14 checks twice across
seven contract families. All 28 rounds pass with stable output digests, covering
eight acceptance paths and six explicit rejection boundaries: duplicate
workflow values, TaskIR integrity tampering, material-chain round drift,
operator-model schema and side-effect violations, and repository path
traversal. The machine-validated report is retained under
`releases/usability-evidence/2.13.9/contracts-validation-qualification.json`.

The former first coordinate, `runtime-engine-solver / solver_execution`, now
meets its `operational` target. The retained remote Linux journey builds the
release Agent and Installer in an isolated lab run, seals and atomically
activates the Agent package through Installer-owned storage, and executes the
same closed-form TaskIR through two distinct Agent processes. Both processes
prove numerical equality, capability rejection, digest-tamper rejection,
watchdog quiescence, and recovery; the qualification work root is removed with
zero residue. The machine-validated report is retained under
`releases/usability-evidence/2.13.8/agent-solver-operational-qualification.json`.
That report alone does not promote Orchestra fleet scheduling or installed
Headless SDK operation. Fleet scheduling is promoted independently by the
retained `2.19.0` qualification described above.

The P0 security cluster now meets its `qualified` target for contracts,
shared desktop UI, Hub, Workbench, all three official Headless SDK bindings,
Installer shell, Orchestra, Agent, Engine, and native Installer. The native
qualification maps 20 asserted checks onto 28 exact module/security-lane
coordinates and repeats every check twice. Its 40/40 retained rounds cover UI
capability boundaries, in-memory Workbench secrets, route-scoped auth, hostile
language-pack rejection, SDK debug redaction and header-injection rejection,
runtime fuzz boundaries, dependency and component integrity, credential
storage, remote deployment metadata, and data contracts. The machine-validated
report is retained under
`releases/usability-evidence/2.15.0/system-security-qualification.json`.
Installed cross-platform penetration testing and multi-host adversarial testing
remain separate operational tiers and are not implied by this local
qualification.

The web control plane also retains an upstream dependency residual: the latest
published Cowlib 2.19.0 release is still marked with unresolved Hex security
advisories. Kyuubiki has lock-bound tests for invalid response-header rejection
and non-reachability of the affected Link serializer, but these do not replace
an upstream patch. The retained installed-package Orchestra takeover journey is
loopback-only and therefore does not qualify public-network exposure. Pin the
first patched upstream release, rerun dependency and control-plane security
lanes, then add adversarial reverse-proxy and direct-listener evidence before
promoting this boundary.

The former leading coordinate, `sdk-headless/workflow_composition`, now meets
its `qualified` target. Its native qualification requires all 230 Rust
Headless workflow-core tests and all 16 CLI execution-boundary tests. It proves
template normalization, service-action coverage, bounded same-job wait
recovery, explicit per-run wait-budget overrides, zero-execution rejection of
contract-invalid batches, retained runtime failure causes, and standard
non-empty execution reports for malformed documents and incompatible
executors. The
machine-validated result is retained under
`releases/usability-evidence/2.13.1`; installed package and remote multi-host
operation remain separate evidence tiers.

The former leading coordinates, `hub-shell/deployment_update` and
`installer-shell/deployment_update`, now meet their `qualified` targets. The
native qualification combines all 60 Installer tests with an eight-test
browser and IPC suite. It proves the Hub-to-Installer handoff, update-source
configuration, digest-verified download, digest revalidation before apply,
installation-integrity follow-up, catalog traversal rejection, tamper
rejection, and managed-path symlink rejection. The machine-validated result is
retained under `releases/usability-evidence/2.12.6`; installed cross-platform
self-replacement and remote fleet rollout remain operational proof tiers and
are not implied by this local qualification.

The former leading coordinate, `sdk-headless/validation`, now meets its
`qualified` target. Its native qualification runner requires all 263 official
SDK tests across Python, Elixir, and Rust, including live loopback transport
checks, 14 paired cross-language failure boundaries, and four shared contract
fixture digests. The machine-validated result is retained under
`releases/usability-evidence/2.12.6`; package-registry installation and remote
service execution remain separate operational proof tiers.

The former leading coordinate, `runtime-protocol/validation`, now meets its
`qualified` target. Its native qualification runner requires all 94 protocol
tests, four configured fuzz profiles totaling 1280 cases, five digest-checked
TaskIR examples spanning Rust and Elixir authoring, all 56 advertised RPC
method round trips, structured TaskIR rejection codes, and strict request,
response, and progress envelope boundaries. The machine-validated result is
retained under `releases/usability-evidence/2.13.1`; installed and multi-host
protocol proof remains a separate operational tier.

The `runtime-protocol/security` and `verification-evidence/security`
coordinates now meet their `qualified` targets through the same retained v2
qualification. It requires 9 named fail-closed boundaries across RPC envelope
state, unknown-method admission, JSON and byte ingress, Task IR digest and
structure rejection, and solver-capability admission. This result is narrowly
scoped: it does not promote GUI, credential, control-plane, Agent, Engine, or
Installer security without independent retained evidence for those surfaces.

The former leading coordinate, `desktop-shared-ui/validation`, now meets its
`qualified` target. The native qualification runner executes the cross-shell
browser suite, requires all 33 tests to pass, preserves Hub, Installer, and
Workbench action counts, and verifies UI-to-native closure, PWDT parity,
workspace-dominant layouts, reversible navigation, regression panels, live
Workbench chunk mounting, controlled Model/Study, System, and Library deep-page
round trips, Store request ownership, shared GUI/PWDT Store manifest mutation,
no-click PWDT Store/Workflow navigation, and Pwdt session recovery. The machine-validated
result is refreshed under `releases/usability-evidence/2.18.3`; installed-package
and cross-platform proof remain separate operational tiers.

The former leading coordinate, `installer-shell/validation`, now also meets
its `qualified` target without inventing a parallel validation framework. The
current cross-shell contract is explicitly mapped back to Installer and its
retained moxi 2.18.3 report reruns all 27 browser/call-chain tests, observes 53
Installer actions with zero missing or failed actions, and preserves four
intentional fail-closed guards. Deployment/update handoff, capability routing,
workspace priority, reversible navigation, and regression-critical panels are
all asserted. The report is retained at
`releases/usability-evidence/2.18.3/desktop-ui-validation-qualification.json`
as historical evidence; `make check-desktop-ui-validation` rechecks the current
full-suite report as part of `architecture-check`.

The former top two coordinates, `runtime-agent-cli/solver_execution` and
`runtime-protocol/solver_execution`, now meet the `qualified` target. Their
shared v2 qualification sends a `solve.bar_1d` TaskIR through a live TCP Agent
into the Rust Engine, checks the closed-form displacement, rejects a digest
tamper, verifies same-process recovery, and retains the machine-validated
report under `releases/usability-evidence/2.12.5`. That retained qualification
remains limited to `solve.bar_1d`. The Agent TaskIR allowlist now also includes
`solve.modal_frame_2d` and `solve.modal_frame_3d`, with
[bounded local macOS live-TCP numerical/recovery verification](../reports/modal-agent-taskir-reliability-20261002.md).
The broader direct solver RPC surface and installed/remote modal execution
are not claimed as equivalent qualified TaskIR coverage.

The [modal matrix normalization follow-up](../reports/modal-normalization-reliability-20261002.md)
unifies dense construction with the prepared inverse's checked sparse entries,
rejects silent coupling loss, and verifies cancellation before eigen-search.
The allocation guard belongs to the matrix builder, not its callers. Bounded
debug microbenchmarks show construction improvement only; the unchanged
128-element unresolved-spectrum case and broader modal qualification remain open.

The [sparse modal product follow-up](../reports/modal-sparse-product-range-reliability-20261002.md)
retains representable weak terms that staged mass/stiffness multiplication
previously lost, rejects non-finite input/output, and preserves compensated
roundoff. Public 129-segment planar/spatial chains cancel during extreme-scale
products and replay with independently checked physical shapes. Ordinary
products retain legacy output bits in the sampled lane; their local debug
checks still have measured overhead, not a whole-engine speedup claim.

The [tridiagonal preparation follow-up](../reports/modal-tridiagonal-preparation-reliability-20261003.md)
shares checked normalization with dense/inverse paths, retains weak couplings,
rejects asymmetry and propagates preprocessing cancellation before search.
Public uniform/heterogeneous 129-segment planar/spatial chains replay with
independent physical residuals below `1e-9`. This closes the bounded extraction
and preprocessing gap, not arbitrary spectra, industrial correlation or
large-scale/installed/remote qualification.

The [modal vector cancellation follow-up](../reports/modal-vector-cancellation-reliability-20261003.md)
checks norm, compensated dot, binary scaling, projection, inverse correction
and smoothing loops at 64-component boundaries without regrouping reductions
or relaxing numerical gates. Public planar/spatial solvers replay independently
checked physical shapes after cancellation. Live local Agent TaskIRs also
release execution slots before replay. These are bounded numerical/recovery
claims; the unresolved
128-element bending request and installed/remote qualification remain open.

The [final modal validation follow-up](../reports/modal-final-validation-reliability-20261003.md)
checks final spectrum and physical-shape scans/norms at 64-component
boundaries without changing their numerical accumulation or residual gates.
Public owned/borrowed calls discard earlier completed modes when a later
shape is cancelled. Uniform and heterogeneous sparse axial chains replay
independently checked physical shapes at extreme common scales, and local
Agent TaskIRs release slots before replay on the same TCP connection.
This closes bounded final-validation recovery checks, not the unresolved
128-element bending request or installed/remote/industrial qualification.

The [inverse-candidate retention follow-up](../reports/modal-inverse-candidate-reliability-20261003.md)
keeps the best fully checked modal pair while permitting private uphill
search steps inside the original four-correction budget. Candidate errors
and cancellation no longer leave a partially overwritten pair. Public
spatial modes and coordinate-scaling checks guard against suppressing a
later successful correction. The 128-element case still fails its original
gate; best-pair retention does not extend its qualification scope.

The [checked-product reuse follow-up](../reports/modal-checked-product-reuse-20261003.md)
removes duplicate products and residual scans for unchanged private modal
iterates. Deflation still refreshes the product, and convergence acceptance
still polls cancellation. Final spectrum and physical-shape checks remain
independent. This reduces bounded work, not the unresolved 128-element
residual or a general performance/qualification gap.

The [long-bending roundoff diagnosis](../reports/modal-long-bending-roundoff-diagnosis-20261003.md)
compares first-mode refinement budgets through 64 steps with an independent
test-only double-double assembly and banded inverse. The sampled 128-element
mode reaches a near-reference direction by eight steps but retains a
relative residual near `2.33e-8`, above the unchanged `1e-8` gate. Independent
wide recomputation agrees with the compensated operator; rounding a resolved
wide reference vector back to f64 can itself exceed the gate. This diagnoses
representation sensitivity, not a proof that every f64 vector must fail.
The production budget stays at four steps. A fix must preserve accuracy
through vector correction, physical-shape recovery and serialization, not
only increase retries or improve the frequency. Complete/repeated spectra,
coordinate scales and recovery still need their original independent gates.

The [representable-candidate feasibility follow-up](../reports/modal-representable-candidate-feasibility-20261003.md)
constructs an ordinary f64 first-mode candidate for the 128-element fixture
that passes the unchanged internal and physical-shape residual gates, with
independent wide verification and bit-preserving protocol JSON readback.
The test-only search uses a supplied rotational/translational partition and
joint neighboring representable updates; it is not a new production path.
This establishes that an extended-precision transport format is not forced
by this particular first-mode case. Runtime admission, generic partition
and coupling selection, reordered/heterogeneous/repeated/multimode spectra,
work budgets and installed execution still need separate verification.
The public 128-element request remains rejected until those boundaries close.

The [coupled-coordinate follow-up](../reports/modal-coupled-coordinate-feasibility-20261003.md)
replaces index-adjacent pair proposals with a bounded projected-column
correlation graph in the test-only candidate search. Freshly reassembled
original, reversed, grouped and mixed reduced-coordinate models pass the
unchanged internal and physical gates, including independent wide checks
and constructed mode-record JSON readback. Binary vector scales and signs,
graph preparation cancellation and bounded failed-budget replay also pass.
The partition is still supplied, and equal-correlation ties retain index
ordering; this is not arbitrary permutation, heterogeneous or multimode
qualification. Production dispatch and its four-inverse-step budget remain
unchanged. Automatic partition selection, orthogonality, runtime work bounds
and full SDK/Engine/Agent admission remain prerequisites for shipping.

The [automatic-partition follow-up](../reports/modal-automatic-partition-feasibility-20261003.md)
selects a bounded fine subset using reorthogonalized column independence
and current f64 grid spacing, without rotational/translational labels.
The test-only pipeline passes the sampled reassembled first-mode internal
and physical JSON-readback gates, plus binary vector scales, invalid/rank
inputs, scaling-loss rejection and cancelled subset selection. This removes
the supplied-partition requirement for these samples, not for all operators.
The half-size split and grid weighting are heuristics; basis rotations,
heterogeneous/repeated/multimode spectra and physical unit transformations
remain unqualified. Production dispatch is unchanged. Joint residual and
orthogonality admission with explicit runtime work/memory budgets remains
the next integration boundary, not a reason to weaken the residual gate.

The [joint-subspace follow-up](../reports/modal-joint-subspace-feasibility-20261003.md)
adds test-only admission that projects private seeds against a validated
orthogonal basis, then checks both the true residual and final overlap.
Individually converged duplicate directions are rejected before the residual
fast path. Two identical, independently assembled beam blocks at 32 and 64
elements per block retain their repeated first-mode subspace under sampled
rotations, orders, vector powers and signs. Perturbed 64-element directions
also require and pass actual correction. Independent wide projectors and
physical mass orthogonality survive constructed mode-record JSON readback.
Cancelled projection/final return and failed-budget replay leave borrowed
seeds and bases unchanged. These checks qualify neither a production
deflated solver nor general multimode spectra: correction can leave the
projected subspace and is then rejected, not retried without a bound.
Heterogeneous/connected spatial clusters, full spectrum and result-envelope
admission, runtime work/memory limits and installed/distributed execution
remain open. The public 128-element failure and its original gates remain.

The [connected-cluster follow-up](../reports/modal-connected-cluster-feasibility-20261003.md)
checks synthetic connected two-beam clusters with different branch stiffness
and generalized inertia. Nonzero connectors survive fresh coordinate assembly,
and an independent closed-entry reference checks the retained f64 operator.
Seventy-two baseline pairs and twelve perturbed cases pass joint residual and
subspace gates. Coordinate-only correction still stalls above the gate; one
test-only inverse proposal followed by unconditional deflation resolves the
sampled perturbations. Twelve physical pairs retain independently checked mass
orthogonality after JSON readback. A gap below the residual tolerance explicitly
demonstrates cluster membership without unique individual mode directions;
duplicates remain rejected. This adds scoped numerical validation only, not
production admission. More than two modes, nonseparable/spatial couplings,
within-branch heterogeneity, work/memory bounds and full SDK/Engine/Agent
execution remain open. The original public 128-element failure is unchanged.

The [nonseparable four-mode follow-up](../reports/modal-nonseparable-four-mode-feasibility-20261003.md)
adds synthetic three-beam fixtures with within-branch stiffness/inertia changes
and offset connectors. Twenty-four freshly reassembled cases admit the first
four production Jacobi seeds against a separate closed-entry wide spectrum;
LDLT inertia brackets cross-check each of the first four root positions.
Eight perturbed four-mode sets require and pass one inverse proposal per mode,
and eight physical sets retain mass orthogonality and projectors after JSON
readback. Duplicate modes and misassigned roots fail explicitly. Cancellation
inside the fourth candidate's projection preserves all three prior directions
and replays in fresh control scopes. This narrows the test-only gap beyond
separable two-mode fixtures, not production or general spatial qualification.
Runtime work/memory budgets, arbitrary spectra/units and full SDK/Engine/Agent
admission remain open; the public 128-element failure is unchanged.

The [bounded single-mode admission follow-up](../reports/modal-bounded-single-mode-admission-20261003.md)
now promotes the shared ordinary-f64 partition/coupling correction into a
limited production path. Non-tridiagonal single-mode requests through 256
active DOFs use the complete spectrum and strict `1e-8` internal/published
gates. The original four inverse corrections remain; a separately bounded
private coordinate search adds at most 80 checked products plus one final
certificate per correction. Dimension preflight, modeled payload/work limits,
three cancellation phases and atomic physical publication precede return.
Eight planar geometry/scale samples, reversed numbering and two small spatial
single-mode fixtures retain independently checked physical shapes after full
result JSON readback. The Rust Headless plan-to-Engine bridge carries the same
acceptance, rejection and cancellation boundaries. The 128-element unit and
large-coordinate single mode now pass; its tiny-coordinate physical shape and
the six-mode long spectrum still fail explicitly. Earlier feasibility packets
retain their historical pre-admission scope. General multimode/cluster
admission, broad coordinate units, measured performance/RSS and live
Agent/installed/remote qualification remain open. Larger models remain sparse;
the new resource estimates are not a system-wide memory or time guarantee.

The [hybrid proposal comparison](../reports/modal-hybrid-proposal-comparison-20261003.md)
adds test-only local QR, anchored global QR, true-residual grid shortlists and
nearby amplitude candidates beside the existing Gram fit. QR recovers an
analytic near-parallel-column sample whose rounded Gram system is rejected;
binary column scaling, row orders, cached factor failure/cancellation and
shared 80-check switching budgets are retained. Unit/large-coordinate modal
candidates preserve independent physical reassembly and constructed complete
result JSON readback. All tested families still reject the 128-element
tiny-coordinate physical mode; a grid search's small residual improvement is
not success. Production selection and residual gates are unchanged. This
narrows candidate-method hypotheses, not runtime or general multimode
qualification. Higher-precision proposals and physical normalization/unit
representation remain investigations, with separate acceptance oracles and
spectral/subspace checks required before promotion.

The [scaled wide publication diagnosis](../reports/modal-scaled-wide-publication-boundary-20261003.md)
now resolves test-only candidates from actual rounded physical K/M with a
supplied coordinate balance and one bounded banded factor. First roots match
production to about one f64 rounding unit and intermediate residuals are near
`6e-17`, but ordinary output rounding and unit expansion exceed the unchanged
gate. Existing bounded corrections qualify unit/large-coordinate unit shapes;
the tiny-coordinate physical stage remains rejected even after normalized
recovery. This is a representation diagnosis, not wide runtime admission or
a proof that no f64 shape exists. Shared scalar reference checks, fixed
32-step work, range guards and cancellation/replay remain test-only. Generic
coordinate selection, representable-vector search, spectral/subspace coverage
and live Agent/installed/remote qualification are still open.

The [joint-neighborhood comparison](../reports/modal-joint-neighborhood-comparison-20261003.md)
now separates direct physical-column construction from three-coordinate
neighboring-f64 search, starting from the same actual polisher seed. Triples
cross an independently checked analytic single/pair barrier and slightly
improve the sampled unit/large-coordinate shapes, but the tiny-coordinate
sample still rejects near `1.740427e-8`; direct physical columns do not change
these outcomes. A separate proposal-work model, shared 80-check counter,
fresh final certificates and phase cancellation/replay remain test-only.
Neither a larger local neighborhood nor high-precision direction construction
rounded back to f64 resolves this sampled boundary. Retained higher-precision
projection and generic representable-vector proposals require separate checks
before any runtime promotion; no gate or broader readiness gap is relaxed.

The [retained wide projection comparison](../reports/modal-wide-projection-comparison-20261003.md)
now keeps double-double tails through binary column scaling, Gram/LDL,
projection, candidate scoring and final coordinate correction. Independent
near-parallel analytic samples recover known solutions under row/scale/sign
changes, and an exact fraction shows why rounding a correction too early can
change output. The sampled automatic half partition preserves the passing
unit/large-coordinate shapes; a fine-rounding neighbor sweep improves them
only slightly. A one-anchor partition rejects all sampled scales, and every
tiny-coordinate family still rejects near `1.740427e-8`. Separate work/payload
models, one shared check counter, cached-factor reuse, fresh certificates and
cancellation/replay remain test-only. Thus these precision/rounding policies
are not runtime remedies. More general joint representable-vector selection
remains open, with independent physical, spectral and subspace qualification
required rather than further scalar-precision claims alone.

The [all-physical-coordinate neighborhood comparison](../reports/modal-physical-neighborhood-comparison-20261003.md)
now avoids fine-coordinate elimination and compares widths one through four
from identical physical-polisher and best checked block-fit seeds. Four
coordinates cross an independent analytic barrier that widths one through
three cannot cross, including sampled coordinate permutations and signs.
The long tiny-coordinate fixture improves only from `1.740427e-8` to about
`1.739997e-8`, still above the unchanged gate. Neighbor search alone rejects
the unit/large-coordinate polisher seeds; already-qualified block-fit shapes
are preserved and independently reassembled after constructed result JSON
readback. Cached wide quadratic scores only propose changes; each forward or
reverse family refreshes the true certificate before retaining a candidate.
A separate resource model, at most 26 certificates, final revalidation and
cancellation/replay remain test-only. This is not a runtime remedy or a proof
of an f64 representation floor. Wider or nonlocal proposals still require
qualification, not just increasing the local group size.

The [coherent rounding phase comparison](../reports/modal-coherent-phase-comparison-20261003.md)
now retains wide unit-shape fraction tails and compares common-threshold
rounding with two thresholds over a supplied coordinate partition. An
independent eight-coordinate barrier is crossed nonlocally, and a separate
closed-entry target shows why two axes can express candidates outside the
one-axis family. Neither policy alone qualifies any of the sampled 128-element
long-beam scales. Follow-on automatic block correction preserves passing
unit/large-coordinate candidates, but the tiny-coordinate comparison still
rejects near `1.740427e-8` from the translated polisher center. The fixture's
translation/rotation partition is supplied knowledge, not a generic policy.
At most 64 shortlisted vectors receive actual certificates, plus initial and
fresh final checks; wide scores never replace the unchanged physical gate.
Payload/work preflights, cancellation/replay and failed final certificates
remain test-only controls. This narrows another nonlocal proposal family,
not the existence of an admissible f64 shape or the unresolved runtime gap.

The [quantized triangular grid comparison](../reports/modal-triangular-grid-comparison-20261003.md)
now finds a test-only f64 unit-shape candidate for the actual tiny-coordinate
128-element first bending mode. Rounding grid coefficients during QR backsolve,
not independently after a continuous solve, with reverse coordinate order and
a radius cap of 65,536 gives a true residual of `6.358818e-9`. It passes the
unchanged `1e-8` gate, independent physical reassembly and constructed result
JSON readback without changing the eigenvalue or frozen anchor. Larger bounds
also qualify unit/large-coordinate examples, but ascending grid-column norms
still reject the tiny example near `1.076473e-8`; natural order and independent
rounding reject all sampled scales. All 130 sampled configurations have explicit
success/failure expectations. One cached factor, four passes, at most six true
certificates and separate resource/cancellation controls remain test-only.
This establishes a concrete representable candidate for this fixture, not a
general nearest-vector optimum or new production admission. Generic ordering,
anchor selection, multimode orthogonality, spectral membership and runtime
performance still need qualification before enabling an engine fallback.

Follow-on comparisons in the same report now retain 72 additional anchor,
sign and numbering cases: 38 accepted, 30 residual rejections and four
unit-norm rejections. Two translation anchors preserve reverse-order
qualification across all three scales and both signs, but a unit-scale
rotation anchor passes the residual gate while drifting beyond the unchanged
norm contract. A test-only unit-shape publication gate now rejects such
candidates without renormalization, with exact-target and cancellation/replay
controls. Reversing coordinate numbering swaps which index-order policy
succeeds; family grouping also changes the residual. Thus this extends the
candidate's measured boundary, not generic numbering robustness or runtime
admission. A representation-independent selection policy and bounded aggregate
fallback costs remain required before production integration.

The [bounded QR portfolio](../reports/modal-grid-portfolio-reliability-20261004.md)
now supplies test-only aggregate cost and failure-control evidence. It chooses
one mass-weighted anchor and tries reverse, natural and grid-norm orders from
the same immutable seed, with at most three sequential factors and nineteen
actual certificates across all attempts. Only typed residual/norm rejections
continue; cancellation, operator faults and malformed certificates stop.
Eighteen sampled beam combinations retain original physical/JSON validation,
including reversed and family-grouped numbering under both signs. Fresh final
validation cannot become another retry. Static aggregate work/payload bounds
are not measured runtime/RSS; generic numbering invariance, broader geometry,
production tiny-case admission and multimode qualification remain open.

The [canonical grid and optimized cost comparison](../reports/modal-grid-canonical-cost-reliability-20261004.md)
expands raw shuffled coverage to 72 cases: 56 accepted and 16 bounded failures;
48 are already-passing seed retention, not correction successes. The alternative
canonical-signature entry passes 90 beam transformations with sign-restored
bitwise equality under joint permutations of fixed assembled inputs. Unique
signatures are mandatory; ties fail before certification. Canonical copying and
mapping have an explicit additional resource reservation, not extra retries.
Three isolated optimized processes measure nine cases each, including rejected
runs and cumulative native process RSS; canonical medians are 13.487-13.773 ms
at 256 coordinates. This is not whole-engine throughput or incremental heap.
Nonuniform geometry/materials, independently rebuilt seeds, signature ambiguity,
multimode orthogonality and reviewed public-runtime admission remain open.

The [heterogeneous grid boundary](../reports/modal-grid-heterogeneous-reliability-20261004.md)
now covers graded/layered material and section properties plus unequal element
lengths across 64/96/128 elements and three coordinate scales. Of 27 fixtures,
six fail upstream normalized-spectrum preparation, also reproduced through the
public solver; their 48 planned transformations never run. The remaining 168
canonical executions retain 104 already-passing seeds, correct 48 shapes and
reject 16 candidates. Independent physical/JSON checks, fixed per-case outcomes,
public failure-to-success replay and real layered-beam late cancellation prevent
those scoped successes from hiding the two downstream and six upstream gaps.
Priority is bounded normalized-spectrum recovery, then unequal-length proposal
qualification, not more index-order retries or relaxed gates. Multimode and
independently rebuilt numbering remain open before production admission.

The [normalized recovery and two-stage publication comparison](../reports/modal-grid-normalized-reliability-20261004.md)
now separates bounded internal directions from final unit physical shapes;
mass-normalized coordinates are not mass-weighted a second time. A distinct
test-only canonical entry recovers five of the six previously blocked fixtures
with frozen eigenvalues. Forty of 48 numbering/sign executions also complete
the alternative physical candidate stage and independent JSON reassembly;
the other eight fail upstream, and binary-scale controls are counted separately.
All five normalized candidates still fail the existing production publication
path, so internal recovery alone cannot count as end-to-end runtime admission.
Separate banded wide-inertia brackets agree with retained roots far inside the
residual scale; Gram, local/global QR, wide projection, raw reverse-grid and
small amplitude probes remain negative controls. Per-stage three-factor and
nineteen-certificate caps are unchanged, but combined pipeline work, ordinary
polishing and measured peak memory still require production-budget review.
Next priorities are the remaining large-scale graded rejection and qualification
of the coupled internal/publication path, not changing roots or relaxing gates.

The [fresh normalized pipeline cost comparison](../reports/modal-grid-normalized-pipeline-cost-20261004.md)
retains that five-success/one-rejection boundary. Twenty-four isolated order
proposals and twelve smaller-radius controls provide no new graded-large
recovery; they are not extra runtime retries. Six isolated optimized processes
each reconstruct the input/pair for one warmup and three samples, preserving
root/direction/published-shape bits and independent physical JSON checks.
Complete candidate phase timing now includes assembly, initial dense Jacobi,
retained-pair refinement, direction preparation, both correction stages and
readback. Initial Jacobi dominates these particular 256-coordinate samples;
timing spread and cumulative process RSS are retained, not relabeled as
whole-engine throughput, incremental heap or production-budget compliance.
Bounded factor/operator-discrepancy research and complete work/allocation
qualification remain priorities without promoting release maturity.

The [wide-factor and bounded-beam diagnosis](../reports/modal-grid-wide-beam-reliability-20261004.md)
separates input rounding from factor precision. Three greedy backends retain
identical sampled bits; shifted-direction versus real-operator seed discrepancies
are below `1e-15` relative and do not explain the large graded rejection. A
separate four-state beam raises successful single-order proposals from six to
eight of twelve, without recovering a sixth fixture or replacing the canonical
portfolio. Every accepted proposal passes physical unit norm and independent
JSON reassembly. Seventy-two numbering/sign and 24 binary-scale controls retain
the same outcome boundaries and accepted vector bits. Six actual certificates,
fixed factor payload/work plans, compact exhaustive references, final receipt
faults and cancellation replay bound this test-only experiment. Complete
production budgeting, unequal lengths, larger search structure and multimode
qualification remain open; more precision alone is not a demonstrated fix.

The runtime API client calibration promotes Hub, Workbench, Installer, the
native Installer service, Protocol, and Headless SDK to required `runtime_api`
coordinates. Desktop clients retain UI-to-native execution closure, the native
Installer retains its serializable Rust API manifest and stable exports, and
Protocol plus Headless now carry scoped current-line verification. Ordinary
runnable lanes were previously capped at `exercised`; v5 treats registration
as planning only and requires exact-coordinate retained claims for execution
evidence as well.

## 1. Numerical Trust

Current weak point:

- all release-gated solve operators are now `qualification` level, but several
  qualifications are still scoped around compact retained fixtures
- readiness v2 now separates reference, convergence, robustness, and retained
  release evidence for all 23 qualification candidates; the current measured
  baseline is `23 complete / 0 partial / 0 thin`, with reference, convergence,
  robustness, and retained-release gaps cleared
- `beam-frame-classic` now links its independent canonical reference to the
  existing `1/2/4/8/16` beam/frame refinement regression, making it the first
  candidate combining complete four-dimensional evidence with an independent
  canonical reference
- `solve.nonlinear_spring_1d` now retains convergence and robustness evidence
  for the current Cardano hardening scope, clearing the last thin
  release-gated operator candidate in readiness v2
- `line-field-closed-form` now retains a 1, 2, 4, 8, and 16 element refinement
  regression for axial, thermal, heat, and electrostatic 1D operators, clearing
  its convergence evidence dimension
- `electromagnetic-plane-patch` now ties its retained electrostatic and
  magnetostatic triangle/quad patch evidence to manufactured linear-field
  refinement tests, clearing the plane electromagnetic convergence dimension
- `modal-frame-sanity` now retains an independent linear generalized
  eigenproblem reference note for Rayleigh stiffness/density scaling, clearing
  its reference evidence dimension
- `screening-cfd-boundary` now retains a Stokes-only manufactured linear-field
  reference note for divergence, shear, viscosity, density, and explicit
  non-Navier-Stokes scope, clearing the final reference evidence gap in
  readiness v2
- `acoustic-bar-closed-form` now retains a 1, 2, 4, 8, and 16 element acoustic
  pressure-field refinement regression for pressure, pressure-gradient,
  particle velocity, and wave number, clearing its convergence dimension
- `advection-diffusion-bar-closed-form` now retains a 1, 2, 4, 8, 16, and 32
  element pure-diffusion refinement regression for concentration, diffusive
  flux, total flux, and zero Peclet number, clearing its convergence dimension; [bounded output hardening](advection-diffusion-service-chain.md#numerical-output-contract) adds orientation/range/cancellation guards; [explicit upwind](advection-diffusion-upwind.md) and its [stabilized research chain](advection-diffusion-research-chain.md) add conservative refinement, opt-in decisions and corruption recovery without general CFD qualification
- `magnetostatic-bar-closed-form` now retains a 1, 2, 4, 8, and 16 element
  magnetic-potential refinement regression for field strength, flux density,
  stored energy, and nodal potential, clearing its convergence dimension
- `spring-1d-closed-form` now retains a 1, 2, 4, 8, 16, and 32 element
  equivalent-chain refinement regression for tip displacement, member force,
  element extension, and total strain energy, clearing its convergence dimension
- `spring-vector-closed-form` now retains 1, 2, 4, 8, and 16 element orthogonal
  axis refinement regressions for 2D and 3D free-node displacement, member
  force, strain energy, and axis-projected node displacement
- `thermal-beam-1d-closed-form` now retains a 1, 2, 4, 8, and 16 element
  free-curvature refinement regression for quadratic displacement, linear
  rotation, retained curvature, near-zero internal force, and zero energy
- `contact-gap-1d-closed-form` now retains 1, 2, 4, 8, and 16 element active
  and inactive penalty-stop refinement regressions for displacement, spring
  force, penetration, contact force, and branch activation
- `truss-2d-closed-form` and `truss-3d-closed-form` now retain 1, 2, 4, 8, and
  16 member area-partition refinement regressions for apex displacement, stress,
  strain, axial-force summation, and total strain energy
- `thermal-truss-2d`, `thermal-truss-3d`, `thermal-frame-2d`, and
  `solid-tetra-3d` now retain explicit boundary-regression robustness artifacts,
  clearing the last readiness v2 numerical-validation gaps
- benchmark-backed accuracy exists across the covered matrix, but the next
  trust jump depends on deeper convergence, perturbation, and reference-tool
  evidence
- some limitations are documented in evidence packets, but they still need to
  become more product-visible in workflow previews and reports

Current Daji hardening focus:

- keep every release-gated physics family at `qualification` without lowering
  the manifest minimum
- turn compact qualification fixtures into richer evidence ladders across
  mechanical, thermal, electromagnetic, CFD/transport, and coupled workflows
- surface explicit failure, assumption, and limitation notes in user-facing
  workflow and export paths

Current progress:

- the composite thermo-electric material loop now cross-validates every
  electrostatic candidate against an independent layered-dielectric closed
  form, retains the maximum relative error as a quality gate, and promotes the
  analytic baseline into the research bundle only when all candidates pass;
  the same loop now retains real `1/2/4/8` electrostatic mesh refinement for
  every candidate
- the composite heat subproblem now retains an independent layered
  thermal-resistance check plus real `1/2/4/8` heat-quad refinement for main
  and materialized candidates; its source is no longer a fixed fixture:
  solved RMS dielectric fields are converted through
  `q = 2*pi*f*epsilon_0*epsilon_r*tan_delta*E^2`, volume-weighted onto heat
  nodes, and guarded by an explicit energy-balance gate
- dielectric permittivity, loss tangent, and each declared thermal-region
  conductivity now close a relaxed temperature feedback loop around the
  electrostatic, loss-projection, and heat solvers; all three retained candidates
  converge in `9-11` iterations with worst final temperature residual
  `9.79e-8 C`, loss change `1.83e-10`, and conductivity change `3.91e-10`, while
  the built-in coefficients remain explicitly labeled screening sensitivities
  rather than qualification-grade material curves
- the converged heat field now projects local mean temperatures into all three
  structural-region expansion coefficients before every main, regularized, and
  interface-graded structural solve; retained coverage is `100%`, the largest
  coefficient change is `3.64e-4`, and the largest resulting peak-stress change
  is `1.65e-4`, while validated nonlinear expansion curves remain open
- the composite thermal-structural subproblem now runs real two-dimensional
  `1/2/4/8` quad refinement for main and materialized candidates, preserving
  the solved heat profile and material parameters; node identity and coordinate
  checks now guard the heat-to-thermal projection before structural execution
- structural follow-up should still regularize the clamp, add interface
  mechanics and local refinement/stress recovery, then correlate against an
  external solver for deeper confidence; this is no longer a tensor blocker
- a retained roller-edge/vertical-anchor diagnostic now proves that restraint
  sensitivity is small for displacement while strain-energy drift remains above
  `22%`; the machine-readable
  diagnosis is restraint-sensitive but persistently energy-nonconvergent and
  cannot override the primary gates
- area-weighted von Mises RMS and P95 recovery now rejects the simpler
  explanation that only one peak element is unstable: finest-pair drift remains
  about `1.6%` and `29.8%`; local refinement,
  higher-order recovery, and independent structural correlation remain open
- cosine grading at the clamp, layer interfaces, and free edges remains
  diagnostic: P95 drift is about `34.1%` and strain-energy drift about `11.9%`;
  this narrows
  the localization diagnosis without promoting structural qualification
- four-level observed-order analysis now refuses displacement extrapolation
  because its sequence is oscillatory, reports about `12.7%` fine-grid GCI for
  asymptotically converging strain energy, and
  classifies peak stress as monotonically divergent; independent correlation
  and a better structural formulation remain the qualification blockers
- the SPD profile path now recomputes residuals against the original matrix
  instead of reporting synthetic zero for dense solves; retained composite
  thermal solves pass at or below `2.15e-14` relative residual in the current
  three-candidate baseline, so
  the remaining failure is isolated to discretization or modeling rather than
  algebraic nonconvergence
- `solve.solid_tetra_3d` now retains parameter-perturbation, rigid-rotation,
  and `1/2/4/8` multi-element affine patch checks in its active qualification
  profile; additive nodal reactions, free-DOF residual, and resultant force
  balance make equilibrium machine-visible while preserving legacy result
  deserialization. A self-equilibrated pure-bending manufactured solution now
  adds strict `2/4/8/16` non-affine displacement, stress, and energy contraction,
  reaching `3.08%`, `14.60%`, and `2.82%` on `24,576` tetrahedra. Distorted and
  interior geometry now retains a separate `4/8/16` convergence ladder with
  minimum mean-ratio quality above `0.2827`; scale-independent quality summaries
  expose distortion counts and near-incompressible locking risk. Per-component
  topology preflight now rejects orphan nodes, hidden rigid rotations, and
  floating disconnected domains; independently restrained components solve in
  one block system, and remapped node/element indices retain the same physical
  response. A general unstructured mesh generator and broad connectivity-family
  corpus, a stabilized incompressible formulation, and independent external 3D
  correlation are now the next-depth boundary
- `solve.plane_quad_2d` now uses a native bilinear isoparametric Q4 kernel with
  full `2x2` Gauss integration instead of two constant-strain triangles;
  distorted `1x1`, `2x2`, and `4x4` affine patches remain exact, and inverted
  connectivity is rejected by Gauss-point Jacobian guards
- `solve.thermal_truss_2d` and `solve.thermal_truss_3d` now retain coupled
  thermal-mechanical rigid-rotation checks with free response degrees of
  freedom; arbitrary assemblies and nonlinear thermal mechanics remain outside
  the qualified scope
- `solve.thermal_frame_2d` now retains a thermally graded and mechanically
  loaded rigid-rotation check; `solve.thermal_frame_3d` now has an optional
  explicit `local_y_axis` contract plus arbitrary 3D rigid-rotation evidence,
  while omitted orientation retains the legacy global-reference behavior
- `solve.frame_3d` now has the same optional `local_y_axis` contract for
  asymmetric sections, with arbitrary rigid-rotation objectivity, cantilever
  mesh-convergence, perturbation scaling, and invalid-axis rejection retained
  in the active qualification evidence
- both thermal frame operators now retain manufactured quadratic-field mesh
  convergence across 1, 2, 4, 8, and 16 elements; axial expansion and all
  represented bending directions demonstrate second-order error reduction
- `solve.thermal_frame_3d` now also retains full-response objectivity for a
  non-collinear three-member spatial chain with independent member orientation,
  thermal fields, and terminal mechanical loading
- branched 3D thermal-frame evidence now covers two fully fixed supports, a
  shared three-member junction, redundant thermal restraint, and load
  redistribution under arbitrary rotation
- `solve.thermal_frame_3d` now supports arbitrary-direction translational
  springs with normalized directions, exact `k n n^T` assembly, reported
  displacement/reaction/energy, axial closed-form evidence, and rotated branch
  objectivity
- arbitrary-axis rotational springs now follow the same projector contract on
  rotational degrees of freedom, report rotation/reaction moment/energy, and
  retain torsion closed-form plus rotated branch evidence
- exact arbitrary-direction translation and rotation constraints now use
  orthonormal nullspace elimination rather than penalty stiffness, recover
  reactions from the full residual, reject dependent directions, and retain
  coupled closed-form plus rotated branch evidence
- `solve.buckling_beam_1d` now provides the first geometric-stability slice:
  linear eigenvalue beam-column buckling, critical reference-load factors,
  normalized modes, Euler-column convergence, and dimensional scaling checks
- `solve.buckling_frame_2d` now derives geometric stiffness from a static frame
  preload, retains portal-frame objectivity and beam-formulation cross-checks,
  and resolves sparse repeated modes with oversampled block iteration
- `solve.frame_2d_p_delta` now carries a selected eigenmode imperfection through
  an elastic precritical load path, accepts explicit measured-shape profiles,
  supports linearized P-Delta and incremental corotational kinematics, and
  retains secant-amplification plus multi-member objectivity evidence; its
  experimental spherical arc-length control exposes both force residual and
  path-constraint error, adaptively cuts back oversized radii, continuously
  targets a visible Newton iteration count, and retains a shallow-arch
  limit-point, descending-branch, and segmented member-instability mesh sequence
  with explicit load increments and limit-point events while preserving load
  control as the legacy default
- stability remains screening-only while complex-frame switched-branch depth,
  automatic problem-scale radius bounds, cross-host adaptive-integration
  qualification, cyclic axial-bending experimental qualification, and broader
  independent external correlation remain incomplete

Qualification focus:

- add convergence checks beyond the retained closed-form or patch fixtures
- add cross-checks against analytic, literature, manufactured-solution, or
  independent reference cases where practical
- keep retained evidence bundles release-addressable for every promoted
  operator family

Moxi readiness standard:

- Kyuubiki can clearly separate release-qualified, scoped qualification,
  experimental, and deferred solver claims without weakening the mainline
  coverage contract.

Primary docs:

- [accuracy-plan.md](accuracy-plan.md)
- [accuracy-baselines.md](accuracy-baselines.md)
- [operator-reliability.md](operator-reliability.md)

## 2. Rust Operator SDK Industrialization

Current weak point:

- the Rust-only operator SDK has descriptors, manifests, readiness checks, and
  preflight; external-local and bound-Orchestra packages now execute through a
  real Agent, including Installer lifecycle coverage
- `cache_scope: none` now holds an exact host-generation lease through dispatch,
  evicts immediately after success or failure, refetches on later demand, and
  is covered under concurrent requests
- `cache_scope: job` now has an explicit terminal RPC, shared-owner retention,
  idempotent release, cancellation cleanup, and final-owner generation eviction
- the same six-stage package journey now passes on native macOS aarch64 and
  physical Linux x86_64, with content-bound smoke/preflight attachments and
  residue-free cleanup
- native Windows installed-package operation now has current-line retained v2
  evidence for the stable JSON C ABI, including MSVC dynamic loading, Agent RPC
  dispatch, bound-Orchestra rotation, tamper recovery, Installer lifecycle,
  residue cleanup, current sources, and SHA-256-bound attachments
- real two-host central acquisition now passes through macOS Orchestra and an
  Installer-managed physical Linux Agent with refetch and residue-free cleanup
- release qualification now measures the actual dynamic ABI path rather than
  borrowing solver throughput: compact p95 is 9.208 microseconds, the 4096-value
  p95 is 366.042 microseconds, and four-worker throughput is about 516,407
  dispatches per second with zero errors; cold activation is 429.674 ms and the
  cached resident activation p95 is 0.417 ms
- the remaining third-party gap is forward compatibility across future operator
  SDK API and ABI revisions

Current Daji hardening focus:

- keep the operator crate template green with descriptor readiness tests
- expose package readiness in Installer preflight JSON and CI gates
- keep TaskIR package identity and entrypoint digest checks fail-closed
- reduce dynamic package activation cost while preserving package discovery,
  admission, library ownership, and source-bound performance evidence
- document the separation between operator SDK and headless SDK everywhere it matters

Qualification focus:

- retain the six-stage external-local qualification from authoring through
  Agent dispatch, tamper rejection, and recovery
- retain Installer-managed activation/removal and bound-Orchestra pull without
  copying the complete central library to every Agent
- retain job-scoped cache retirement at the explicit workload boundary,
  including shared ownership and cancellation
- retain the macOS/Linux multihost report and its four SHA-256-bound child
  attachments under `releases/usability-evidence/2.16.4/`
- preserve the historical Windows report under
  `releases/usability-evidence/2.15.0/` and the current stable JSON C ABI v2
  report plus bound attachments under `releases/usability-evidence/2.19.0/`
- retain the two-host central acquisition report under
  `releases/usability-evidence/2.19.0/` and recheck both fetch sequences,
  eviction, refetch, stable ABI, and zero residue
- retain and recheck the source-bound operator SDK performance report under the
  same release evidence directory
- add operator package compatibility fixtures for future SDK API changes

Moxi readiness standard:

- a competent Rust developer can write, package, preflight, and run a custom
  operator without private project knowledge.

Primary docs:

- [operator-sdk.md](operator-sdk.md)
- [operator-library-centralization.md](operator-library-centralization.md)

## 3. Agent, Orchestra, And Mesh Reliability

Current weak point:

- authority boundaries are documented, but long-running failure behavior still
  needs more evidence
- distributed execution must prove recovery from partial failure, package
  fetch failure, node loss, and stale authority state
- persisted workflow transitions now use backend-atomic compare-and-swap; an
  eight-writer SQL regression admits one generation owner and rejects seven
  stale snapshots, and the local memory backend follows the same contract
- active-owner lease expiry is now implemented across memory, SQLite, and
  PostgreSQL; a second Orchestra remains standby, expired ownership increments
  a fencing token, and a stale owner cannot enter protected persistence writes
- the native operational lane now retains a two-Orchestra PostgreSQL journey:
  the owner is killed without graceful release, standby takes token 2, the
  former owner identity is fenced back to standby, and all temporary database,
  tunnel, process, port, and log state is removed
- the remaining gap is package and duration depth: repeat the journey from
  Installer-managed packages, then add long-running workflows and explicit
  database-network disruption

Current Daji hardening focus:

- keep agent and orchestra authority modes explicit
- ensure every agent execution failure reports a machine-readable reason
- preserve the retained capacity-normalized scheduling, per-Agent utilization,
  cooldown, rejoin, numerical, and cleanup evidence as the fleet policy evolves
- continue remote-server tests through Installer-owned paths instead of ad-hoc
  SSH operations

Qualification focus:

- retain fault-injection-style tests for package rejection, node loss,
  watchdog-visible failure reasons, and scheduler retry
- record scheduler, agent, package, engine, and workflow versions in run
  provenance
- prove centralized and decentralized mesh modes without treating one as a
  second-class fallback

Moxi readiness standard:

- one bounded workflow can survive ordinary distributed-system failures without
  cascading into an unexplained global failure.

Primary docs:

- [agent-orchestrator-boundary.md](agent-orchestrator-boundary.md)
- [headless-agent-contract.md](headless-agent-contract.md)
- [installer-remote-control.md](installer-remote-control.md)

## 4. Executable Task IR Stability

Current weak point:

- Elixir can remain the fast authoring layer, but the executable structure that
  reaches agent engines must be language-neutral
- the TaskIR surface still needs more golden examples and compatibility gates

Current Daji hardening focus:

- keep TaskIR independent of UI, Phoenix, React, and Elixir-only runtime state
- make package fetch, readiness, dispatch, and result serialization visible in
  task previews

Qualification focus:

- freeze the first executable TaskIR compatibility surface
- add golden TaskIR examples for Rust-authored and Elixir-authored tasks
- add digest and replay checks for representative workflows

Moxi readiness standard:

- agent engines execute a stable task representation, not a private frontend or
  language-runtime convention.

Primary docs:

- [operator-task-ir-digest.md](operator-task-ir-digest.md)
- [workflow-graph.md](workflow-graph.md)
- [workflow-dataset.md](workflow-dataset.md)

## 5. Frontend And Runtime Consistency

Current weak point:

- the architecture says GUI, headless SDKs, agent, and orchestra should share
  backend capabilities, but experience parity is not fully proven
- Workbench still needs an obvious main workflow loop for serious users

Current Daji hardening focus:

- keep GUI actions, headless flows, and Installer preflight aligned around the
  same backend reports
- continue modular UI loading and layout safety work without hiding backend
  state behind UI-only behavior

Qualification focus:

- add one obvious Workbench path: prepare model, choose workflow, preflight,
  run, inspect, export, recover
- make mobile/WebView frontend constraints compatible with remote runtime use

Moxi readiness standard:

- the GUI is a first-class client of the same system, not a special runtime
  that secretly owns core behavior.

Primary docs:

- [app-runtime-boundaries.md](app-runtime-boundaries.md)
- [ui-architecture-migration.md](ui-architecture-migration.md)
- [mobile-gui-runtime-boundary.md](mobile-gui-runtime-boundary.md)

## 6. Security And Fuzz Coverage

Current weak point:

- security checks exist, but fuzz and hostile-input coverage should become more
  systematic around manifests, TaskIR, workflow datasets, credentials, and
  package loading

Current Daji hardening focus:

- keep dynamic library loading behind explicit host policy
- keep credential storage sandboxed and visible
- add more manifest and workflow malformed-input fixtures

Qualification focus:

- fuzz TaskIR, workflow dataset contracts, operator manifests, and package
  preflight parsing
- add red-line tests for path traversal, stale authority, invalid certificates,
  and unexpected runtime residue

Moxi readiness standard:

- common malformed or hostile inputs fail closed with useful diagnostics and no
  hidden residue burden.

Primary docs:

- [security.md](security.md)
- [architecture-red-lines.md](architecture-red-lines.md)
- [packaging-and-deployment.md](packaging-and-deployment.md)

## 7. Automated Material Research Loop

Current weak point:

- the research loop is real enough to be promising, but it still needs one
  flagship repeatable example that explains why Kyuubiki is different
- optimization metrics and reports need to feel like product primitives, not
  demo notes

Current Daji hardening focus:

- keep the heat-spreader example reproducible
- expand score contracts and feasibility explanations
- connect headless SDK output, evidence bundles, and report artifacts
- require explicit Headless executors and reserve `research` posture for the
  no-mock service path
- retain execution-authority evidence proving that local material exploration
  used real Rust solver kernels without fallback
- qualify generic Headless research rounds with contiguous input fingerprints,
  guarded patch lineage, complete service execution, and numeric domain metrics

Qualification focus:

- add a coupled multiphysics material exploration example
- include parameter sweep, optimization objectives, ranking, failure
  explanations, and exported report artifacts
- run the same example through CLI/headless and Workbench-facing paths

Current progress:

- retained material research bundles now reject missing, mock, or fallback
  execution authority across the initial run, next run, and every chained run
- generic non-material workflows now have a first-class round evidence contract;
  repeated batches and unrelated `n/a` report columns no longer qualify as
  research progress
- KCore now retains a complete generic research series rather than loose JSON
  files: export and verify both recheck every service report, metric digest,
  ancestry link, and replayable parameter patch before accepting the package
- the native `kcore research-export` path now converts an ordered minimal round
  list into that profile, removing hand-authored role and entrypoint wiring
- the composite thermo-electric panel bundle is still correctly classified as
  screening-only until external validation, failed quality gates, and
  low-confidence material cards are addressed
- a dedicated two-dimensional steady-current operator now feeds solved
  `sigma|E|^2` bulk loss into the temperature fixed point and regional heat-mesh
  checks; lumped contact resistance and finite-impedance terminals are now
  solver-supported, while geometric crowding baselines, validated interface
  parameters, and contact-to-heat mappings remain the electrical-physics gap

Moxi readiness standard:

- Kyuubiki can show one honest automated materials-research loop that is
  repeatable, inspectable, and useful even if still scoped.

Primary docs:

- [material-research-roadmap.md](material-research-roadmap.md)
- [automated-material-research-example.md](automated-material-research-example.md)
- [material-score-contract.md](material-score-contract.md)

The first recovery subtier is now executable: native workflow fault injection
proves branch isolation and fail-fast behavior. The Rust agent watchdog now also
proves failure-reason retention, execution-slot release, and a healthy follow-up
execution. Its stale-timeout sub-tier proves heartbeat refresh, timeout reason
retention, cooperative cancellation, late-result deduplication, and slot reuse.
Orchestra process-loss injection now proves post-dispatch Agent disconnects,
idempotent failover, duplicate-export prevention, and checkpoint-authorized
replay through retained evidence. Installer journal replay now has a v2 state
machine, digest-bound plan identity, atomic main/next/previous storage, and
retained process-loss evidence proving that completed steps are not replayed.
This still does not close distributed recovery: remote host kill/rejoin needs
retained fault-injection evidence on a managed physical deployment.

## Priority Order

Use the dated [current tensor status](#current-tensor-status) and regenerated
`release_readiness.planning_queue` for the immediate evidence backlog. The
sequence below is the broader research hardening strategy, not a claim that
the reopened v5 coordinates have been closed.

Early Daji uses one bounded, real Headless research loop as the acceptance
spine. A retained run must bind its objective, input and package identities,
runtime posture, metrics, quality decisions, failures, and exported lineage.
The loop remains screening-only wherever independent numerical evidence is
missing. More operators or a larger node count cannot compensate for a broken
research journey.

| Order | Hardening outcome | Existing tensor coordinates |
| --- | --- | --- |
| 1 | Repeat a complete research loop on an Installer-managed runtime without mock execution or hidden GUI setup. | `sdk-headless/sdk_headless`, `runtime-agent-cli/solver_execution`, `runtime-installer/deployment_update` |
| 2 | Reject invalid physics and qualify metrics with independent references and convergence evidence before ranking. | `runtime-engine-solver/solver_execution`, `runtime-engine-solver/validation` |
| 3 | Diagnose process loss, partitions, and cancellation; resume only authorized work without duplicate results or cascading failure. | `runtime-agent-cli/validation`, `orchestra-control-plane/validation`, `orchestra-control-plane/workflow_composition` |
| 4 | Preserve TaskIR, operator identities, checkpoints, and KCore lineage across restart and replay. | `runtime-protocol/validation`, `sdk-headless/persistence_provenance`, `runtime-engine-solver/persistence_provenance` |
| 5 | Make GUI review, PWDT automation, and human intervention consistent with the same persisted backend state. | `workbench-shell/product_surface`, `workbench-shell/runtime_api`, `workbench-shell/persistence_provenance` |
| 6 | Measure sustained throughput, tail latency, memory, and cancellation cost on the qualified journey before expanding scale. | `runtime-engine-solver/benchmark`, `runtime-agent-cli/benchmark`, `orchestra-control-plane/benchmark`, `sdk-headless/benchmark` |

Security, approval boundaries, and resource budgets are constraints on every
row, not a later phase. Critical security defects and data-loss risks preempt
the order above. Windows installed journeys, macOS/Windows installed recovery,
and remaining update/rollback gates retain their independent release priority;
Linux-first research qualification does not waive another platform's gate.

Every closure needs a regression case and retained evidence at the actual
module/function/evidence coordinate, including its version, platform, and
execution scope. If a journey exposes a missing coordinate or insufficient
target, recalibrate the tensor explicitly instead of treating its current
target percentages as complete industrial coverage. This planning update does
not promote evidence grades, relabel historical runs, or close release gates.

Current nonlinear-structure progress includes sampled limit-point events and
bounded symmetric-tangent inertia diagnostics. Nonzero inertia changes outside
a limit-point neighborhood now produce explicit bifurcation-candidate brackets.
Transitions up to 128 reduced DOFs now retain a normalized critical mode for
branch construction. Candidate intervals can now be narrowed by configurable,
equilibrium-corrected inertia bisection. Opt-in positive and negative
critical-mode constraints now recover independently equilibrated branch seeds
without mutating the primary path. Both retained seed directions now support
isolated 64-point arc-length continuation with independent radius adaptation,
cutbacks, failure diagnostics, switched-path event fields, rigid-rotation
objectivity, and typed engine JSON transport. An explicit positive finite branch
radius now carries both retained directions through a physical load minimum and
onto the subsequent rising segment without contaminating the primary path. The
optional dimensionless minimum-radius ratio now bounds both adaptive shrinkage
and failed-step cutbacks relative to that visible nominal branch radius. The
same machinery now retains objective positive and negative paths on a branched
arch topology and contains a later non-distinct seed as a local failure. The
transition observer and engine route now also retain one to four ordered modes;
an exact repeated two-mode twin-arch subspace produces four mode-attributed
branch families. An explicit pairwise-combination option additionally probes
the normalized sum and difference of every retained mode pair, records the
component weights and solved projections, and continues all four added
twin-arch directions. A separate caller-weighted vector now selects an
arbitrary direction over two to four retained modes without combinatorial
growth; an exact three-mode repeated subspace retains both signed equilibria,
actual component projections, and continuation. A bounded automatic fan now
adds four deterministic projective directions for three modes and up to sixteen
for four modes, prioritizes full-dimensional combinations, and retains solved
component attribution through the engine route. One or two optional adaptive
layers now refine nearest changing-response boundaries with normalized,
projectively unique midpoints and a per-layer base-sample budget. Refinement is
now hierarchical: child intervals retain only changing endpoint responses and
halve their parent's projective angle. Probe origin, refinement level, and
parent angle remain visible through the engine route. An independent analytic
boundary at 37% of a 90-degree projective arc now proves eight levels of exact
angle halving while the bracket keeps containing the reference, separating the
refinement convergence claim from any one FE fixture. A ten-element Williams
toggle-frame path now correlates the first external snap-through limit event
against the published analytic load within 5%. A separate 8/16-element pinned
Euler column correlates a sampled bifurcation candidate and two signed,
continued branches against `pi^2 EI / L^2`; the finer switched seed moves
toward the analytic load. An exact repeated pair now recovers the analytic
double eigenvalue and uses orthogonal gauge columns to keep local, same, and
opposite pairwise branches distinct without freezing caller-weighted nonlinear
rotation. A midpoint-coupled pair now externally correlates the symmetric and
antisymmetric eigenvalue split and continues the first connected symmetric
branches. Its antisymmetric invariant path now also resolves the ordered first
and second inertia transitions and continues the secondary opposite-direction
branches against the raised Rayleigh load. A 0.5% right-column stiffness
perturbation now removes those symmetry invariant subspaces: an independent
two-coordinate Rayleigh reduction verifies both mixed eigenloads and
eigenvectors, and the lower and upper mixed single-mode branches continue with
bounded errors. The same case exposed and closed a false-positive boundary:
pairwise branch probes are now solved only inside a degenerate critical
eigenspace. Separated modes return an explicit local rejection instead of four
nominal combinations collapsing onto one physical branch. A three-column
complete midpoint-coupling graph now supplies the complementary positive case:
its uniform mode retains the Euler factor, its two graph-Laplacian modes share
the external `pi^2 EI / L^2 + 6 k L / pi^2` factor, and all eight individual
and pairwise probes in that connected mixed repeated subspace are distinct and
continue with bounded errors. A five-point parameter grid now perturbs the
third-column inertia and one coupling edge independently; all three factors
and the repeated-root split track a closed-form reduced 3-by-3 spectrum. This
completes the linear two-parameter spectral unfolding. Two combined-parameter
points on opposite sides first established external mixed-eigenvector
attribution, signed nonlinear branches, and bounded continuation. A five-point
semicircular path now tracks that identity around the repeated origin by
maximum neighboring mode overlap; every FE critical direction and branch seed
retains the corresponding attribution and bounded continuation. The test was
split into a dedicated triplet submodule before this expansion. Primary
arc-length paths now export a full reusable state contract, validate all DOFs
and constrained components on import, correct the displacement to equilibrium
under changed model parameters, preserve generalized branch orientation, and
return the next reusable state through the engine JSON route. A retained
three-stage regression seeds a selected nonlinear mixed branch on one side,
crosses the exact repeated point, and exits after eigenvalue ordering exchanges
without losing its physical mode identity. This state-seeding capability is
now backed by a typed parameter-path operator. It carries the last accepted
state across compatible models, retains failed attempts, and recursively
inserts interpolated midpoint models under bounded depth and minimum-fraction
controls. The operator is available through Engine and CLI RPC, and a forced
convergence-basin regression proves that failed large jumps recover through
visible quarter-point insertions. Fixed-load state correction now falls back
to a joint displacement/load hyperplane corrector. Optional state-tangent and
target-shape overlaps remain visible; an explicit target shape transports the
predictor only on active shape DOFs and is authoritative over a turning
tangent. A non-singular 3-by-3 serpentine surface now retains external mixed
mode alignment above 0.75 and both numerical error gates below `1e-7`; the
exact repeated point remains covered separately as a subspace crossing. The
lower asymmetric connected branch now also carries a 64-point trajectory from
`1.36e-4 L` to `1.75e-2 L` against an independent complete-elliptic-integral
two-column reduction. Its maximum load error is 2.326%, its minimum mixed-mode
alignment is 0.999989, and every FE point retains both `1e-7` gates. The next
equivalent-topology gate now replaces the direct coupler with two series
members and a free intermediate node, adds an unloaded spectator branch, and
retains a 64-point external trajectory to `1.72e-2 L` with the same 2.33% load
and 0.999989 direction bounds. This covers series/spectator isolation. A
four-column degree-three star now closes the interacting-topology gap: unequal
inertias and three unequal live couplers retain all-column participation over
64 externally seeded points to `1.83e-2 L`, with 2.321% maximum load error,
`4.46e-5` maximum external residual, and 0.999977 neighboring direction
overlap. This work also added a continuation-state identity guard so a
fixed-load Newton correction cannot silently replace a nontrivial imported
branch with the trivial equilibrium. The remaining stability depth is now
partially entered: `solve.frame_2d_material_p_delta` applies element-scoped
incremental bilinear axial return mapping with linear kinematic hardening
inside the corotational Newton assembly. A 16-element column tracks an external
pre/post-yield reference within `2e-7` for shortening, stress, signed plastic
strain, backstress, accumulated plastic strain, and tangent modulus. Trial
states are rollback-safe and only converged accepted substeps commit history.
An explicit cyclic load-factor schedule now exposes compression, unload,
reverse tension, unload, and reload histories at every requested point; a
five-point external bilinear reference verifies residual strain, backstress
reversal, and accumulated plasticity. Element materials now also accept an
initial axial stress that participates in the return mapping, internal force,
and material-geometric tangent. Opposite parallel residual forces retain an
explicit zero-load state, while imbalance on any free DOF and initial states
outside the yield surface are rejected before Newton iteration. The same
zero-state material tangent now defines the material operator's linear
eigen-buckling baseline: self-equilibrated compression lowers and tension
raises the retained critical factor, while a zero initial stress exactly
recovers the ordinary elastic result. The remaining material gates are
no longer blocked on a first fiber-section implementation: optional
section fibers now integrate independent material histories at two Gauss
stations, carry self-equilibrated residual stress, and produce coupled axial
force, end moments, and a full generalized consistent tangent. Discrete elastic
`EA`/`EI`, pure-axial bilinear response, partial axial-bending yield, residual
stress resultants, and the 6-by-6 element Jacobian are retained checks. The next
gate now includes a 4/8/16/32-fiber sequence that converges monotonically to
the analytic rectangular elastoplastic bending moment, plus a committed
axial-bending reversal path whose moment changes sign and whose accumulated
plasticity grows after reversal. Longitudinal integration is now explicitly
configurable at 2, 3, or 4 Gauss points; a nonuniform plastic-curvature field
approaches a 50,000-sample midpoint reference monotonically, with the four-point
error below half the two-point error. An opt-in bounded p-adaptive mode now
evaluates fixed-identity 2/3/4/8/12-point candidates, selects the lowest order
within the requested generalized-force tolerance, and retains all 29 candidate
histories per fiber so order changes cannot remap plastic state. Results expose
the active order, active and evaluated fiber-point counts, and retained error
estimate; elastic fields downshift to two points while a nonuniform plastic
front promotes to twelve. A first protocolized section library now expands
tagged rectangle, I-section, circular, hollow-box, and asymmetric T-section
dimensions into the same unified fiber execution IR while preserving exact
area, centroid, and second moment; explicit and library fibers are mutually
exclusive. A bounded `layered` form now covers custom nonoverlapping
piecewise-width and asymmetric profiles with deterministic sorting and exact
continuous section properties. A native `polygon` form now validates and
discretizes finite simple three-to-64-vertex rings, including concave profiles,
while preserving exact continuous area, centroid, and bending inertia in the
same fiber IR; self-intersection and degenerate geometry are rejected. The next
step now adds a bounded fiber-material catalog: explicit fibers and layered
regions resolve material IDs into numeric per-fiber elastic/plastic properties,
the zero-state composite tangent replaces the parent elastic buckling baseline,
and retained two-phase references cover transformed elastic stiffness plus
selective soft-phase yielding. This remains a perfectly bonded uniaxial model.
A reusable `self_equilibrated_quadratic` residual-stress template now projects
its generated field against the discrete constant and linear section modes,
then normalizes it to a caller-visible peak. The full solver retains zero
section axial force and bending moment, reports the initial fiber stress range,
rejects mixed explicit/template sources, and checks each generated stress
against its referenced phase yield surface. A first bounded phase-local damage
law now uses equivalent plastic strain to degrade nominal
fiber stress and its consistent tangent. Retained tests cover the active
damage tangent by central difference, frozen unloading, rollback-safe trials,
protocol visibility, and a two-phase section in which only soft-phase points
damage. A separate `solve.cohesive_interface_1d` operator now contributes a
history-dependent bilinear traction-separation contract with damaged unloading,
complete tensile failure, and compressive closure. A four-node zero-thickness
`solve.cohesive_interface_2d` kernel now adds independent displacement-jump
interpolation, rotated local/global tractions, directional tangents, and
two-point Gauss histories with a complete self-balanced `8 x 8` element
tangent. Retained rigid-motion, antisymmetric-jump, and central-difference
checks now guard its direct assemblability. A separate
`solve.cohesive_interface_mesh_2d` path now performs constrained multi-element
assembly, incremental Newton equilibrium, shared-node force accumulation, and
rollback-safe Gauss-point history commit. Proportional non-zero displacement
constraints now carry retained softening and complete-failure paths through
peak traction. Explicit per-step controls now add cyclic unload/reload and
non-proportional normal/shear paths with visible step summaries. Its retained
one- and two-element closed forms and singular-rigid-mode fixture move the
interface line beyond a single prescribed history. Optional linear component
connector springs now share the same global DOF assembly. A retained
connector-and-cohesive series reference verifies common force equilibrium,
displacement decomposition, and connector energy through solver, Agent RPC,
and workflow paths. Small-displacement linear 2D host trusses now reuse the
public truss element/result contract and contribute physical `EA/L` stiffness
to the same global system. A retained length-one series reference verifies
interface/axial-force balance, displacement decomposition, strain, stress, and
energy density across the same execution layers. Constant-strain plane-stress
triangles now add the first continuum host using the public plane-element
contract. A prescribed-apex series reference verifies analytic stiffness
partition, common force, strain, stress, and energy through Solver, Agent RPC,
and Engine Workflow. Fully integrated bilinear plane-stress quads now add a
second continuum host using the native Q4 `2 x 2` Gauss kernel. A rectangular
series reference independently verifies the same interface opening, extension,
force, stress, and energy through all three execution layers, while positive
Gauss-point Jacobians are enforced before assembly. Linear Euler-Bernoulli 2D
frames now add rotational host DOFs without changing existing translation
indices. A tip-loaded bending reference retains exact relative deflection,
rotation, root moment, stress, and energy through Solver, Agent RPC, and Engine
Workflow; invalid sections and orphan rotational data fail before iteration.
The same solver now performs sparse global tangent assembly and sparse
free-DOF projection through the shared `MatrixAssembler` contract. A retained
96-element model reports 3,072 nonzeros across 768 DOFs (`0.005208` fill) and
uses the observable symmetric-band Cholesky path. Softening or wide tangents
retain a bounded pivoted dense fallback. A separate
`solve.cohesive_interface_mesh_3d` path now closes the first six-node triangular
surface and tetrahedral solid-host co-assembly gate with a shared global
residual, three-direction history, rotated-coordinate closed form, and retained
1,440-DOF sparse regression. The next interface gates are shell-host
co-assembly, scalable sparse-indefinite factorization,
fill-reducing ordering, arc-length and adaptive-step continuation,
coupled mixed-mode/friction laws, experimental references, repeated cross-host
performance qualification, and larger localization-sensitive meshes. The
retained five-state independent
20,000-station cyclic reference promotes from order 2 to 12 and holds the
maximum generalized-force error to 0.218395%; the retained regression gate is
now 1%. A paired
120-element release benchmark now measures the adaptive path against fixed
two-point integration with identical response and 12 Newton iterations:
adaptive median time is conservatively 18.91% higher and peak RSS increases by
4.44 MiB in independent three-repeat processes on the retained Mac host. This
is now paired with a retained three-repeat Linux lab screen: fixed and adaptive
medians are 902.874 ms and 914.646 ms respectively, with identical response and
12 Newton iterations. The remote summary path rejects pair or response drift.
This establishes reproducible Mac/Linux screening; repeated multi-host
performance qualification and larger localization-sensitive cases remain open.
The first internal
complex-topology isolation reference also proves
single/multi-mode spectral consistency and fixed-load host-response invariance
after adding an unloaded free branch; the 128-mode and 256-inertia caps are
observability limits, not arc-length solver size limits.

## 2.0 Boundary Rule

If a capability cannot be made repeatable, inspectable, and honestly scoped
for the Daji readiness gate, it should remain an experimental or deferred
capability rather than weakening the first trust line.
