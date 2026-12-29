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

The active profile is `daji-3-10-automation`. The book and source packages
target `3.10.6`. The [sealed Workbench candidate](current-line.md#version-and-evidence-ledger)
is still `3.8.4`. The [December 29 review](../reports/tensor-recalibration-20261229.md)
compares the 3.10.6.a working tree with the [December 28 review](../reports/tensor-recalibration-20261228.md).
See the
[December 27 review](../reports/tensor-recalibration-20261227.md),
[December 23 review](../reports/tensor-recalibration-20261223.md),
[follow-up](../reports/coverage-p0-3103-20261223.md),
[November 27 beam review](../reports/tensor-recalibration-20261127.md) and
[November 13 Store review](../reports/tensor-recalibration-20261113.md)
for historical scopes, not updated certifications.

| Measure | December 28 | December 29 |
| --- | ---: | ---: |
| Coordinates meeting all targets | 49 / 81 | 49 / 81 |
| Structural gaps | 0 | 0 |
| Required dimensions without evidence | 0 | 0 |
| Required dimension grades met | 193 / 220 | 193 / 220 |
| Grade only / scenario only / both missing | 3 / 20 / 9 | 2 / 20 / 10 |
| P0 coordinates at target | 34 / 59 | 34 / 59 |
| P1 coordinates at target | 15 / 22 | 15 / 22 |
| Dimension-score progress | 94.6% | 94.6% |
| Scenarios at target on the December 28 list | 63 / 108 | 63 / 108 |
| All named scenarios at target | 63 / 108 | 63 / 109 |

Of 32 gaps, 20 already meet their dimension grade but lack specific scenarios.
Do not add the 46 open scenarios to 32 open coordinates or treat the dimension
score as reliability. Readiness is `blocked` with 25 P0 coordinates plus a
separate usability decision.

The weighted queue starts with `runtime-engine-solver/validation`,
`sdk-headless/sdk_headless`, `workbench-shell/validation`,
`runtime-installer/deployment_update`, then `hub-shell/product_surface`.
The solver still needs acceptance of published physical modes, multimode
recovery, independent assembly after renumbering and a blind beam comparison.
A qualified grade does not supply those four missing results.

| Workstream | Coordinates | Next acceptance boundary |
| --- | --- | --- |
| Study handoff | Workbench / `sdk_headless` | [Source round trip](tutorial-headless-rust.html#study-session) passed on two graphs. Quit an installed Workbench at a pause, advance with Rust, reopen, reject the stale receipt, explicitly continue the same job and compare the saved result and solver starts. This is separate from cross-language policy parity. |
| Programmed GUI | Hub, shared desktop, Installer, Workbench / `gui_automation` | 11/14 scenarios met; 5/20 grades at target; 0/4 owners fully qualified. [Three apps quit, three jobs resumed](../reports/installed-optical-cold-resume-3106.md). Still qualify installed stale and uncertain writes, and same-intent inspection retry after a lost acknowledgement. |
| Revised goal | Workbench / `gui_automation`, P0, position 13 | [Change one condition and delegate the rest](book-ch03-architecture-boundaries.html#changed-goal). Reopen both versions independently. Check reuse and actual attempts, not just final text. A new owner, expired grant or unresolved write is not permission to resume. |
| Model credentials | Hub security | Isolated installed relaunch, exact endpoint binding, rotation and deletion; no keys in reports. |
| Portable execution | Protocol / `sdk_operator`; Workbench / `sdk_headless` | Prove the built package through native entry and the same portable policy across official SDKs. Admission fixtures and Rust parity alone are not enough. |
| Current evidence | Headless runtime API; verification benchmark | Close the eight outstanding entries after 55 of 63 skipped Rust cases passed separately. Requalify all languages without skips. [3.10.4 diagnostics](../releases/usability-evidence/3.10.4/benchmark-1m-diagnostic.json): 35/40 completed. Address the beam timeout, check its thermal counterpart and resolve the spring and both modal residual failures before requalifying all 40 on one build. |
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

The [retained qualification history](weakness-roadmap-qualification-history.md) records earlier runs and promotion decisions.
Use the current tensor above for remaining work, not those historical classifications.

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
| 5 | Reconcile cross-window Lese execution, local PWDT actions and human intervention with the same saved project. | `hub-shell/gui_automation`, `desktop-shared-ui/gui_automation`, `installer-shell/gui_automation`, `workbench-shell/gui_automation`, `workbench-shell/persistence_provenance` |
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
