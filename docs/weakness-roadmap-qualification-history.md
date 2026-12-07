# Retained Qualification History

Historical companion to the [weakness roadmap](weakness-roadmap.md#current-tensor-status).


The following progress records describe their original runs and the earlier
promotion policy. They preserve useful evidence, but are not fresh runs and do
not override the roadmap's current queue. A prior coordinate-level promotion is no longer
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
