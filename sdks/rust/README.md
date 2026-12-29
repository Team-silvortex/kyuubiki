# Kyuubiki Rust SDK

Protocol-driven Rust SDK for Kyuubiki headless integration.

## Role

The Rust SDK is the native embedding line for agents, solver-side utilities,
installer tooling, local automation, and high-confidence reference runners. It
shares the same headless contracts as the Python and Elixir SDKs; Rust CLIs are
packaged examples over those contracts rather than the only supported entry.

## Callback control without a scripting runtime

The [portable truss](examples/controlled_study/truss.json) is a strict
`JobRequest` (solve kind and SI payload). It contains no endpoint or authority.
The [runnable comparison](../../docs/tutorial-headless-rust.html#study-control)
shows three mutually independent entry points. Choose one, not all three,
unless you explicitly want three separate solves.

- With only an Agent, use `KyuubikiSession::drive_direct`. Each successful
  solve gives the callback the remaining count and an owned result. Return
  `ControlFlow::Break(value)` or `ControlFlow::Continue(next_job)`. No retries
  are implicit. See the [two-step feedback test](tests/direct_study_live.rs).
- With a control plane, use `KyuubikiAgentClient::prepare_study` and keep
  that handle. [Native control](examples/controlled_study.rs) can yield
  before Submit, Wait or ReadResult. Changes of caller do not replay Submit.
- [The optional Lese adapter](adapters/lese/src/lib.rs) is a separate
  consumer, not a feature required to build this crate. Give it a bounded
  subset of stages on the same handle. A script never selects the endpoint.

For a completed unbound axial bar or 3D truss, serialize
`study.completed_receipt()?` before consuming the outcome. The borrowed
`kyuubiki.study-receipt/v1` record needs no CLI envelope. [Workbench can
recheck it](../../docs/tutorial-headless-rust.html#study-return) on the same
service, even after reopening an identical draft. This is not an offline
result or a way to attach a direct solve to a versioned project.

`drive` yields between operations, not inside a blocking poll. A pause is
neither cancellation nor persistence. After an uncertain submission, stop
at `Reconcile`; use external evidence before deciding about another study.
An observation failure leaves the reading stage intact. An unsuccessful
terminal status never fabricates a result. The timeout applies per operation;
synchronous DNS can consume the budget before the first socket is opened.

## Continue one composite workflow across hosts

Use a [study session](../../docs/tutorial-headless-rust.html#study-session)
to change controllers **between** graph steps. The same Orchestra keeps the
original job, inputs, scheduler state and artifacts. This is not a local
`ControlledStudy` pause, nor a transfer between unrelated servers. There is
no GUI, Lese or Python dependency in the Rust client.

1. Review the [portable receipt](../../schemas/study-session.schema.json)
   exported by Workbench as a `study_session::StudySession`. Or persist a fresh
   32-character lowercase hex ID first, then call
   `ControlPlaneClient::start_study_session` once with the graph, inputs and stop.
2. Use `advance_study_session(&paused, stop_after)` to request a later **cumulative**
   node count, then `wait_study_session(&accepted, timeout)`. In-flight parallel
   solves finish together. Trust the actual receipt count, not the requested
   stop. Serialize the new paused receipt for the next host.
3. On completion, `read_study_session_result` verifies the original job and
   ordered node outcomes. Inspect failed and skipped nodes separately.
   After a timeout or conflict use `read_study_session(id)` on the original
   service. A read never advances a session. Do not retry a write blindly.

To inspect the file **without contacting Orchestra**, run the
[example](examples/study_session.rs) from the repository root with cached dependencies:

```sh
cargo run --offline --locked --manifest-path sdks/rust/Cargo.toml --example study_session -- --check < sdks/rust/fixtures/study-session.paused.json
```

For the fixture, expect `scope: file-only`, revision 1, `paused`, 1 of 3 nodes
resolved. Replace the input with the downloaded file (UTF-8 JSON, at most
2 MiB). This checks internal consistency, not freshness or permission to
advance. The summary is **not** a receipt; keep the original file.

With `--advance PORT STOP_AFTER`, the same example sends a request to a local
service and writes the successor to stdout. Use a different output file.
The [two-workflow integration test](../../tests/integration/workbench-study-session-live.mjs)
compares both handoffs to uninterrupted jobs, including actual Agent starts.

To reproduce from the repository root with the normal build dependencies and
Playwright Chromium installed, prepare the binaries and frontend once. Also run
`MIX_ENV=test mix compile` in `apps/web` before the test: the isolated server
uses the precompiled test environment. Use the default Cargo target directories.

```sh
cargo build --locked --manifest-path workers/rust/Cargo.toml --release --bin kyuubiki-cli --bin kyuubiki-runtime
cargo build --locked --manifest-path sdks/rust/Cargo.toml --example study_session
npm --prefix apps/frontend run build
node tests/integration/workbench-study-session-live.mjs
```

The test prints the evidence directory. Read `summary.json` for the two
graphs and the unmodified tutorial input, `race.json` for a delayed Workbench
write rejected after SDK takeover, and `faults.json` for two lost responses
and a placement failure. The browser is closed before each SDK handoff.
An additional browser deliberately races the SDK on the load ramp.

## Native Agent API Security

`SolverRpcClient` can use verified TLS 1.3 and a connection-scoped Agent API token.
Configure the Agent's token, certificate and private key together before connecting;
partial configuration stops startup, and TLS errors never trigger plaintext retry.

```rust
use kyuubiki_headless_sdk::{AgentApiSecurity, SolverRpcClient};

let security = AgentApiSecurity::from_pem(
    &std::fs::read_to_string("credentials/agent-ca.pem")?,
    "agent.example",
    std::env::var("KYUUBIKI_AGENT_API_TOKEN")?,
)?;
let agent = SolverRpcClient::new("agent.example", 5001).with_api_security(security);
let descriptor = agent.describe_agent()?;
```

Inject a cryptographically random 32..256-character URL-safe token from your secret
manager; never put it into task parameters, source control or command-line arguments.
The certificate name must match its SAN. Keep the source-IP allowlist and explicit
trusted-LAN control policy: this token is not an Orchestra binding or permission to
repeat an uncertain task. Existing examples remain plaintext unless explicitly wired
with `with_api_security`; merely setting the environment variable does not upgrade them.

See the [native Agent TLS guide](../../docs/book-ch04-runtime-modes.html#agent-api-security)
for server configuration, GUI access, rotation and current scope. Python/Elixir clients,
Orchestra outbound RPC and automatic peer discovery are not yet TLS callers.

## Research example

For an opt-in, paid model-driven experiment, see the
[model-driven research guide](../../docs/research-model-driven.html).
`examples/model_driven_thermal_research.rs` lets a model select bounded synthetic
designs, runs them through this SDK, independently checks the numerical results,
and requests a separate model review. Provider integration is example-only;
it adds no model-provider dependency to the public SDK library. Offline safety
tests run with `cargo test`; actual API calls require explicit opt-in and an
external credential file. This is a research example, not an autonomous shell.

`examples/model_driven_thermal_reference.rs` follows up with eight approved
temperature/reference scenarios and a mandatory 20-case mesh matrix. It checks
uniform heating/cooling, unchanged boundary temperatures with a changed strain
reference, energy and independently reconstructed mechanical equilibrium. See the
[reference-decoupling guide](../../docs/research-model-driven.html#reference-decoupling)
for opt-in execution and the distinction between reconstructed and solver-reported
support reactions. The model chooses experiments; numerical gates remain caller-owned.
Append `coupling` after the output directory for the
[32-case Poisson/material-coupling suite](../../docs/research-model-driven.html#material-coupling):
nonzero and layer-dependent Poisson ratios, unequal expansion/conductivity ratios,
uniform heating/cooling and per-layer field-error checks through the same runner.
Use `planar` instead for [32 free-transverse and shear patches](../../docs/research-model-driven.html#planar-patches):
only three rigid-mode restraints, regular/distorted Q4 meshes, stress-invariant,
all-DOF equilibrium and strain-energy checks. This homogeneous affine-field suite
does not qualify general heterogeneous free expansion or non-affine convergence.
Retained planar results can be replayed offline before payload cleanup; see the
guide for the explicit opt-in test. No API call is needed for replay.
Use `bending` for [24 non-affine thermal-bending cases](../../docs/research-model-driven.html#thermal-bending):
nonuniform through-height temperature, material jumps, reconstructed equilibrium
and explicit mesh-convergence gates. Homogeneous cases are mechanically free;
bilayer cases use analytical self-equilibrated end tractions and must not be
presented as arbitrary traction-free bilayer validation. This suite distinguishes
continuum error from solver residuals and checks the thermal term's energy sign.

`examples/layered_thermal_research.rs` runs 14 bounded heat-to-structure workflow
cases through `KyuubikiAgentClient`, without a GUI or a separate research CLI.
It retains requests, results, checksums and real job ids, checks analytical
temperature/flux/expansion references, and exits nonzero on a failed gate.
Use a new output directory on the compute host:

```sh
cargo run --locked --manifest-path sdks/rust/Cargo.toml \
  --example layered_thermal_research -- research-round-001
```

See the [HTML research tutorial](../../docs/research-layered-thermal.html) for
parameters, authentication boundaries, limitations and first findings.
Append `thermal-patch` after the output directory to select 288 free/clamped
thermal-expansion cases, or `all` for all 302 reference cases. These suites share
the same reviewed submission, retention and numerical-gate path; no mock is
substituted for service execution. Current-source engine verification and
installed-service acceptance are reported separately.

After retaining a successful service round, use the read-only verifier to fetch
the same job identities and compare every result against the original evidence:

```sh
cargo run --locked --manifest-path sdks/rust/Cargo.toml \
  --example verify_layered_thermal_research -- research-round-003 research-readback-001
```

It submits no new jobs and requires the retained request/result digests, expected
case inventory, output contracts, and independent numerical gates to agree.
Restarting services is an external deployment action; retain process lifecycle
evidence separately before claiming restart durability. JSON decoding enables
`float_roundtrip` so scientific values retain their IEEE-754 representation
through save/reload, without introducing a comparison tolerance.

SDK library/example fixtures are bundled under `fixtures/`; repository tests
additionally check their parity with shared schemas. Bootstrap-document tests
still require repository documentation and the other official SDK surfaces.

## Durable Direct-Agent Modal Research

`examples/durable_modal_research.rs` submits a synthetic two-material,
unequal-length cantilever through the official `SolverRpcClient`. It requests
four bending modes and checks them against independently assembled stiffness,
original lumped masses, bracketed spectral roots, physical residuals and mass
orthogonality. This is a small numerical reference, not material certification.

Use an explicitly managed Agent with a durable execution store. Set
`KYUUBIKI_RESEARCH_AGENT_ENDPOINT` to its loopback `host:port`; this raw RPC
example adds no network authentication and must not expose an Agent publicly.
Choose a new caller-owned 32-character lowercase hexadecimal execution ID:

```sh
cargo run --locked --manifest-path sdks/rust/Cargo.toml \
  --example durable_modal_research -- submit tmp/modal-study-001 0123456789abcdef0123456789abcdef
cargo run --locked --manifest-path sdks/rust/Cargo.toml \
  --example durable_modal_research -- inspect tmp/modal-study-001 tmp/modal-export-001
```

The parent `tmp` directory must exist. `submit` saves input and a typed-digest
`DurableExecutionIntent` before sending, then retains admission separately.
Before creating those files, it calls `describe_durable_agent_store()` and
requires `DurableAgentStoreStatus::ready_store_id()`. This official SDK helper
distinguishes `Ready`, `Disabled`, `Busy`, `Unavailable` and `AdmissionBlocked`
instead of treating a retained `store_id` as proof of availability. Missing or
contradictory descriptor fields fail closed; write-failure or inventory admission blocking
is checked even when the store remains readable.

This is one read-only snapshot, not a reservation, authentication, a capacity
check or guaranteed future admission. The Agent still makes the final decision.
There is no automatic polling, retry or replay. Existing pinned executions do
not require a new-admission readiness gate: a busy recovery read remains a
`SdkError::Rpc` with `durable_execution_busy` and its original details, never a
`not_found` or failed-task receipt. After an explicit later read, the original
execution can still be reconciled. See the
[durable store readiness regression](../../reports/headless-durable-store-readiness-20261025.md).

Native write-failure tests now exercise actual pending-file collisions at both
admission and receipt publication. After the write fails, the descriptor reports
`AdmissionBlocked`: the example rejects fresh work before creating local records,
and direct SDK submission is also refused by the Agent. Previously committed
results remain readable and independently exportable. Explicit Agent restart
discards pending names, never promotes their contents, and may restore readiness
for a new study; the original missing/unknown execution remains unresolved.
Readiness is not proof of task completion or permission to repeat its submission.
See the [native write-failure follow-up](../../reports/headless-durable-store-readiness-20261025.md#native-write-failure-follow-up).

`inspect` only reads the original store/ID and exports to a new directory.
If acknowledgement was lost, a completed receipt can be reconciled against
that saved intent and exact input, then independently checked before publication.
Changed input, different endpoint/store/digest, non-completed status, or a
present but corrupt/contradictory admission blocks result export. An old intent
without the typed digest cannot be upgraded by trusting a returned receipt.
After a valid observation, a later inspection failure keeps the raw receipt;
use a fresh output directory for another explicit read.

The example's formal export now lives under `verified/result.json` and
`verified/verification.json`, not directly in the output root. `receipt.json`
is raw diagnostic evidence, not a qualified result. The example checks the
physical result before staging, compares staged bytes with the original
serialization, and independently checks the disk readback. A same-parent
directory rename then publishes result and verification together. Consumers
must require both files, `passed: true`, matching execution identity and the
recorded result SHA-256; a directory name alone is not evidence.

Failed exports clean only their own `.verification-pending` directory. A
forced process kill can leave that pending directory, which is never a formal
export and is not reused automatically. Use a fresh output directory to read
the original execution again, without resubmission. Existing exports and
pre-existing staging data are not overwritten. This is a single-writer local
example, not a generic SDK filesystem policy, hostile-filesystem guarantee,
multi-writer transaction or host-power-loss qualification. See the
[publication-boundary regression](../../reports/headless-modal-export-publication-20261025.md).

The example's input, intent, admission and raw receipt records are also staged:
write a new same-directory `.NAME.pending` file, synchronize it, require exact
readback, then publish the final name with a no-replace hard link. The pending
alias is removed after publication; unsupported filesystems fail closed rather
than falling back to an overwriting rename. The writer uses the same 8 MiB
example-local record limit as the reader and only the four fixed filenames.

Ordinary failures clean only newly owned staging files. A forced process kill
can leave a partial or complete pending record, which is neither promoted nor
reused automatically. An interrupted admission write therefore leaves no corrupt
final admission; recovery can inspect the original task using its already saved
input and intent. Missing/partial intent remains a blocked local record, and
`not_found` is never permission to resubmit. Existing corrupt final admission
still blocks recovery and is not downgraded to missing. This is local process-kill
recovery, not directory/host-power-loss durability, a filesystem migration policy
or a generic SDK persistence API. See the
[record-publication interruption regression](../../reports/headless-modal-record-publication-20261025.md).

If export stopped after a complete `receipt.json` was retained, recover the
derived files without bringing the Agent back online:

```sh
cargo run --locked --manifest-path sdks/rust/Cargo.toml \
  --example durable_modal_research -- recover-export tmp/modal-study-001 tmp/modal-export-001 tmp/modal-export-recovered
```

`recover-export` is an explicit example-local offline operation, not a solver
resume/retry or generic SDK storage API. It binds the saved input/intent,
optional admission and completed receipt, rechecks the physics, and publishes
to a new directory using the same staged verification. It never reads/promotes
pending result files, modifies source evidence or contacts an Agent. The new
directory must be outside both source trees, including resolved parent aliases;
its parent must already exist. The receipt copy is reserialized from the checked
JSON; source bytes remain unchanged, and typed result identity is preserved.

Missing/partial/failed/unknown/foreign receipts and corrupt or contradictory
admission block recovery before output creation. Any existing `verified` entry
in the source, even an empty directory, file or dangling link, also blocks it:
use `verify` to diagnose published evidence instead of bypassing it. If the final
receipt is missing, only a fresh online `inspect` can read the original task;
pending receipts cannot authorize offline export or resubmission. This does not
authenticate caller-owned records or prove the current remote state. See the
[offline export recovery regression](../../reports/headless-modal-offline-export-recovery-20261025.md).

Recheck an existing export without an Agent or endpoint configuration:

```sh
cargo run --locked --manifest-path sdks/rust/Cargo.toml \
  --example durable_modal_research -- verify tmp/modal-study-001 tmp/modal-export-001
```

`verify` is an example-local, read-only consumer, not a generic headless CLI or
SDK storage policy. It checks the saved input hash and typed intent, optional
admission, original completed receipt, formal result hash/content and report
identity/claims, then repeats the independent physical checks. It neither
contacts the Agent nor creates, repairs, promotes or overwrites files. Missing
admission can still reconcile through the saved intent; present corrupt
admission cannot be ignored. Pending-only or incomplete exports fail.

The fresh JSON verdict goes to standard output with
`verification_source: "offline_recomputed"`. Historical root/residual arrays
must have valid finite shapes but are recomputed, not used as numerical truth.
`historical_diagnostics_match: false` explicitly flags differing diagnostics;
it does not by itself invalidate a result that passes fresh physical checks.
This avoids demanding bit-identical diagnostic arithmetic across toolchains.
The check does not authenticate a set of mutually forged records, verify the
current remote store, or qualify arbitrary modal models. See the
[offline readback regression](../../reports/headless-modal-offline-readback-20261025.md).

The independent reference also checks the full submitted input echo, each mode's
angular frequency against its eigenvalue and Hz value, its declared
`participation_norm` against the Euclidean norm of its shape, and the returned
minimum/maximum frequency summaries. Here `participation_norm` is a shape norm,
not an effective modal mass or participation factor. Missing, malformed or
contradictory fields reject both publication and offline revalidation even if
all saved copies and hashes agree. Elementary derived-value checks allow normal
floating-point rounding; the separate original-result binding remains exact
over typed values. This model-specific reference stays outside the generic SDK
and Agent engine. See the [modal metadata regression](../../reports/headless-modal-metadata-validation-20261025.md).

The modal example uses one bounded evidence reader for input, intent, admission,
receipt, published result/report and staged readback. Each file is limited to
8 MiB of encoded data and must be a regular non-symlink file in a non-symlink
immediate container. Only a genuinely absent admission leaf is optional;
broken links, directories and unreadable files cannot downgrade to missing.
Duplicate JSON object keys (including nested or escape-equivalent keys),
trailing documents, invalid UTF-8 and excessive parser depth are rejected.
Read/parse failures identify the affected filename. The same read supplies
both exact bytes for hashing and the parsed value.

This is the four-mode example's file policy, not a model-size or general SDK
RPC limit. It is not an exact JSON-heap budget, a complete ancestor-path check,
or a defense against hostile concurrent filesystem changes. See the
[bounded evidence regression](../../reports/headless-modal-evidence-boundaries-20261025.md).

Embedding applications should persist `DurableExecutionIntent::new(...)` with
input and endpoint before calling `submit_prepared_durable_agent_task` once.
Use `inspect_durable_agent_task` and `intent.handle_from_report` after transport
loss; `DurableExecutionHandle::completed_result` still requires completion.
The convenience `submit_durable_agent_task` also checks the input digest, but
does not persist anything for its caller. Raw inspection and retained-handle
fetch remain available. These checks bind identity/content, not authenticity
or scientific validity. Persistence, protected endpoint configuration and
numerical validation remain the embedding application's responsibility.
`outcome_unknown` and `not_found` never authorize automatic resubmission. An
explicit new attempt must use a new ID and remains separate from the old one.

For recovery discovery, `list_durable_agent_executions(&store_id, after, limit)`
reads exactly one page from the caller-pinned store. The bound is 1 through 64;
invalid query arguments fail before any connection. The returned
`DurableExecutionIndexPage` contains admission metadata, not task outcomes or
result payloads. The SDK validates the exact v1 shape, store/schema/replay policy,
bounded identities, strictly increasing unique IDs after the supplied cursor,
and an explicit next cursor matching the final entry of a full page. It never
follows cursors, submits, cancels or retries work automatically.

```rust
let page = client.list_durable_agent_executions(&original_store_id, None, 32)?;
for entry in &page.executions {
    println!("{} {}", entry.execution_id, entry.method);
}
// Fetch another page only when explicitly needed, retaining the original store pin.
let next_cursor = page.next_cursor.as_deref();
```

Use a selected ID with retained input/intent and `inspect_durable_agent_task`,
then verify the original receipt and physics. An index entry cannot construct
a completed execution handle. A readable list does not validate result receipts;
corrupt receipt reads still fail. A missing known admission or orphan receipt
blocks the native index even when its ID lies before the requested cursor.
Pages are not an atomic snapshot across calls: concurrent admissions can require
a later explicitly requested scan from the beginning. Empty pages are not proof
of historical non-execution or permission to replay. Store IDs are not credentials.
After explicit filesystem repair, restart the Agent to rescan capacity accounting;
live index readback alone does not reconcile cached entry/byte counts. There is no
automatic record repair. Local source-built mixed-state restart, cursor and store
replacement tests are in `tests/durable_execution_index_live.rs`; this is not
installed, authenticated remote, cross-language or host-power-loss qualification.

Before reserving fresh work, the native Agent now compares finalized record names,
regular-file types and encoded lengths against startup/successful-commit accounting.
Unexpected additions, losses, size changes or scan errors block new admission until
explicit restart after inspection. The descriptor exposes the latched
`admission_blocked_after_inventory_change` flag; the SDK maps true to
`AdmissionBlocked`. Older descriptors may omit this flag; a present non-boolean
is invalid. Descriptors themselves do not scan the directory or reserve capacity.
Intact existing receipts and healthy in-flight completion remain available.

This performs one metadata scan with keyed lookups, capped at 4,097 directory entries;
it does not read result payloads, verify unchanged-length content or defend against
concurrent filesystem writers. Pending `.next` files count toward the directory
bound but not committed-byte accounting; their exclusive publication/write-failure
and restart-discard rules are unchanged. No live cleanup or automatic counter repair
occurs. A refusal remains `durable_execution_unavailable`, not a certified capacity
rejection or permission to retry. See the [live inventory regression](../../reports/headless-durable-store-readiness-20261025.md#live-inventory-follow-up).

Both original-ID inspection APIs validate `not_found` as an absence observation,
not a partial execution receipt. Besides the pinned lookup identity and explicit
replay denial, it cannot carry a non-null admission request/process/method/digest,
response, result, error or progress/event payload. Optional `resumable` and
`execution_started` must be absent, null or boolean false. Neutral optional nulls
and unrelated diagnostic metadata are retained; neither creates an execution
handle, proves historical non-execution or permits resubmission.

Known missing native admissions, orphan receipts and checksum failures remain
`durable_execution_unavailable` errors with the original RPC diagnostics, not
`not_found`. The research example does not create an export on those errors.
Explicit restoration of the exact original records can restore readback;
restoring an interrupted admission alone still yields `outcome_unknown`, not
completion. No automatic repair is added. Complete deletion of all evidence
before restart is not detectable by the ledger's process-local known-ID set;
retain caller history and never treat later absence as retry permission. See
the [missing-record recovery regression](../../reports/headless-missing-execution-boundaries-20261025.md).

Both durable submission APIs distinguish a validated native capacity refusal as
`SdkError::DurableAdmissionRejected { report }`. The report preserves the reason,
message and identity of this attempt. The SDK checks its exact v1 shape, original
store/execution/input/method, current RPC request ID, bounded text and explicit
`execution_started: false` / `automatic_replay_authorized: false` flags. Currently
only the native `store_capacity` reason is accepted; unknown reasons or fields,
foreign IDs and contradictory reports remain uncertain protocol errors.

This is not an execution receipt, historical absence proof or permission to
retry. A lost refusal reply still leaves the caller uncertain: retain the input
and intent, inspect the original ID and do not automatically resubmit. A normal
duplicate observation may carry its original admission request ID and remains
readable at capacity. Generic RPC error details cannot manufacture a validated
refusal. Error classification is `FailureClass::Rpc`, not a retryable transport
classification; exhaustive `SdkError` matches must handle the new variant.
Callers own retention of this diagnostic. The research example surfaces the
error and preserves input/intent but does not save it as `admission.json` or add
a rejection file automatically. See the
[real capacity and lost-refusal regression](../../reports/headless-durable-admission-rejection-20261025.md).

Retain full observations when later reads must also preserve a known outcome.
`fetch_durable_agent_execution(&handle)` validates identity but the handle does
not contain previous terminal contents. Use
`fetch_durable_agent_execution_after(&retained_receipt)` for one read-only fetch
that also checks consistency with that observation, or call
`handle.validate_followup(&retained_receipt, &observed_receipt)` on records you
already have. A retained `completed`/`failed` outcome cannot change status,
disappear into a nonterminal state, replace its result, or rewrite its failure
code/message/details. Conflict is an error, not permission to resubmit.

The comparison covers known v1 terminal fields with lossless typed values,
including signed zero and low binary64 bits, without cloning a large result
payload. Optional absent/null wire fields are equivalent; unrelated observation
metadata is not a new outcome. This adds no wire digest or exchange format.
History-aware fetch validates and bounds retained terminal content before
connecting; a remote outage cannot hide that local content is unusable. The
retained commitment is computed once per call and reused after the read, not
stored in a global cache or persisted as a new wire field.
Running and unknown observations have no committed terminal payload and may
reconcile with a valid original terminal receipt. They still grant no replay
authority. A consistent failed receipt remains inspectable, not a successful
physical result; `completed_result` still returns the original solver error.

This is explicit caller-owned history, not a global SDK cache, authentication
or a complete chronological state machine. Save input/intent and the full
receipt before relying on later history checks. The example applies the same
SDK rule between a present saved admission and the observed/exported receipt
for both `inspect` and offline `verify`. See the
[terminal consistency regression](../../reports/headless-terminal-observation-consistency-20261025.md).

Real-Agent tests also remove a completed or failed native receipt while retaining
its admission, then force-terminate and restart the Agent. Identity-only reads
report `outcome_unknown`; history-aware reads reject that regression. The example
can retain the unknown observation as diagnostic `receipt.json`, but never
publishes it under `verified/` or replaces old evidence. An intact prior export
still passes offline verification with the Agent stopped; that does not certify
the live store's health. Explicit restoration of the exact native receipt recovers
the original result or original failure details, without recomputation. See the
[terminal-loss follow-up](../../reports/headless-missing-execution-boundaries-20261025.md#terminal-receipt-loss-follow-up).

The example preflights local admission shape/intent binding before online
endpoint configuration or fetching, and before offline receipt consumption.
Known corrupt evidence therefore produces its local filename error without
contacting an Agent or creating an export. `submit` and `inspect` also reject
occupied destinations (including dangling links) and absent/non-directory
parents before network access. Parents must already exist. This read-only path
check is not a reservation or permission guarantee; the final exclusive
directory creation and publication checks still protect existing output.
Valid local records can still conflict with a later remote observation, which
is checked after fetching and may retain a raw diagnostic receipt, never a
verified result. See the [local preflight regression](../../reports/headless-modal-local-preflight-20261025.md).

For a separately decoded result, call
`handle.validate_completed_result(&receipt, &result)` before using it. This
requires the original identity-bound successful receipt and compares typed
content without copying the full payload. Signed zero, binary64 bits, integer
precision and integer-versus-float distinctions are preserved; object-key order
and equivalent JSON spelling are not differences. Missing and null fields
inside a result remain different, unlike optional wire-envelope fields.

This is not a physics verdict or file-integrity check. Check retained file bytes
against their recorded hash separately, then verify physical admissibility;
none of these three gates replaces another. The modal offline reader now uses
this SDK gate instead of ordinary JSON equality, which loses the sign of zero.
A consistent failed receipt still returns the original solver error, not a
matching result. No format, network request, automatic repair or replay is added.
See the [result-content regression](../../reports/headless-result-content-binding-20261025.md).

Terminal receipts validate their inner RPC version, original request ID,
exclusive result/error state and non-empty failure code/message, not only the
outer observation response. A valid failed receipt makes `completed_result`
return the original `SdkError::Rpc` with code, message, `request_id` and optional
`details`; it never becomes a result. Invalid or contradictory receipts remain
rejected before their diagnostics can be treated as a trusted failure context.

`make test-sdk-modal-recovery` builds disposable development binaries and runs
real local Agent process-kill, lost-acknowledgement/request, ledger replacement,
export/readback and numerical negative controls. Shared golden digest vectors
are checked by both the standalone SDK and Agent protocol. Tests clean their
own temporary directories. This is not a
host power cut, installed runtime qualification or the unresolved long-bending
multi-mode production campaign. See the [HTML tutorial](../../docs/tutorial-headless-rust.html#durable-modal-research).

## Direct RPC Resource Policy

`SolverRpcClient` validates protocol version, exact request identity, progress
payloads and mutually exclusive success/failure states. Known duplicate
envelope fields, foreign replies and invalid frames fail instead of becoming
results. Each call uses a process-wide sequence in its ID; this is correlation,
not authentication. It does not automatically retry or cancel a timed-out task.

Retained RPC JSON also rejects duplicate object keys at every nesting level in
results, error details and retained progress frames, including escaped spellings
of the same key and repeated identical values. Ambiguous bytes produce a JSON
error, not a solver result, definite failure or known non-admission decision.
After dispatch this error does not establish whether execution occurred: keep
the original intent/receipts and inspect that task explicitly without replay.

Parsing preserves integer/float distinctions, binary64 bits and signed zero;
the same key in different objects is valid. It uses the destination object map
instead of a second duplicate-key set, retaining existing byte/depth budgets.
This is the Rust direct-RPC byte boundary, not a cross-language JSON policy or
authentication. It cannot discover duplicate keys already lost in an externally
decoded `Value`; caller file readers still own their byte-level checks. Ignored
unknown terminal-envelope fields are not retained payload. See the
[raw-message ambiguity regression](../../reports/headless-rpc-json-ambiguity-20261025.md).

The native Agent now also rejects duplicate decoded keys in its checksummed
execution records before typed decoding can hide them from the SDK. Ambiguous
stored results or error details return `durable_execution_unavailable`, never
normalized completed/failed reports. The same gate checks prepared bytes before
publication. Valid bytes retain ordinary typed numeric decoding; no solver
arithmetic or wire schema changes. A checksum is not authentication, and neither
inspection nor restart repairs rejected records. See the
[native-record follow-up](../../reports/headless-rpc-json-ambiguity-20261025.md#native-record-follow-up).

Native persisted terminal envelopes are also closed: `response` accepts only
`rpc_version`, `id`, `ok`, `result`, `error`; its error envelope accepts only
`code`, `message`, `details`. Unknown fields, including null-valued extensions,
are rejected before generic RPC decoding can discard them. This prevents a
progress/terminal mixture or an extra result in the error envelope from being
silently normalized into an apparently valid observation. Required version,
identity and success fields stay required; no version is inferred.
The actual `result` and error `details` remain open JSON payloads, preserving
their arbitrary field names, numerical types and bit patterns. Shared RPC
decoding and serialized record bytes are unchanged. Admission-only discovery
can remain readable, but result inspection, duplicate lookup and export fail
without repairing or replaying the task. See the
[terminal-shape follow-up](../../reports/headless-rpc-json-ambiguity-20261025.md#native-terminal-shape-follow-up).

Native admissions also validate their identities before execution reservation
and on readback: a 64-character lowercase hexadecimal request digest, nonblank
control-free request/process/method text of at most 256 UTF-8 bytes, and a solver
method with a nonempty `solve_` suffix or `run_operator_task_ir`. Text is not
trimmed or normalized. A duplicate must match both the retained digest and method.
Mutually matching admission/receipt files do not excuse invalid identity fields;
native inspection and affected index pages fail without changing those files.
Index validation covers returned records, not every page or large result payload.
This does not consult the operator registry, recompute inputs absent from native
records, or authenticate valid-shaped replacements. Retain caller input/intent
and receipts for the independent binding checks. See the
[admission-identity follow-up](../../reports/headless-rpc-json-ambiguity-20261025.md#native-admission-identity-follow-up).

Native startup no longer adopts a populated store under a new identity when
`owner.lock` is missing or empty. Only a directory with no other entries can
initialize an owner; admissions, receipts, pending files and foreign entries all
block bootstrap before pending cleanup. Restore the original owner file with
the Agent stopped, rather than regenerating an ID or substituting a fresh store
for the caller's pinned one. Whole-store loss still looks like a fresh directory,
so caller-retained identity remains necessary. This intentionally removes the
old populated-store empty-lock compatibility path; it adds no migration or
backup generation. See the
[bootstrap follow-up](../../reports/headless-rpc-json-ambiguity-20261025.md#native-store-identity-bootstrap-follow-up).

Remote `SdkError::Rpc` preserves the validated response identity and optional
structured diagnostics. Locally generated configuration errors have neither.
Match `SdkError::Rpc { code, message, .. }` when the additional context is not
needed; exhaustive patterns and manually constructed variants must account for
the new fields. Diagnostic content is untrusted data, never retry permission.
`Display` emits only code/message, while `Debug` includes details. Neither is a
general redaction policy: apply caller-owned access and logging rules before
retaining or exposing remote messages, raw receipts or structured details.
See the [failure-context recovery report](../../reports/headless-failure-context-recovery-20261025.md).

Inspect `client.limits()` or configure `SolverRpcLimits` with `with_limits`:

| Setting | Default | Meaning |
| --- | --- | --- |
| `max_request_bytes` | 256 MiB | Encoded request payload; reject before connecting |
| `max_response_bytes` | 256 MiB | Each incoming payload, checked before allocating its buffer |
| `max_progress_bytes` | 4 MiB | Cumulative encoded progress/heartbeat payloads |
| `max_progress_frames` | 4096 | Maximum retained progress/heartbeat messages |
| `io_timeout` | 15 seconds | Idle I/O and per-address connection wait |
| `call_timeout` | 30 minutes | Shared network deadline, not extended by heartbeats or partial reads |

These are encoded-byte budgets, not exact parsed-JSON memory limits. Set larger
budgets explicitly for a known large solve and align them with Agent limits;
the SDK never silently expands them or resends an oversized request. Zero
progress budgets reject progress rather than silently dropping diagnostics.
OS hostname resolution is synchronous and cannot be forcibly interrupted by
this client, though its elapsed time consumes the deadline. Request encoding
precedes the deadline; numerical execution has its own server-side policy.
A timeout or protocol error after dispatch does not prove that execution
failed. For durable work, retain the intent and inspect the original execution.
Closing the connection can still trigger the Agent's own disconnect policy;
absence of an SDK cancellation RPC does not guarantee that work keeps running.
The example does not add TLS or authentication to raw Agent RPC.

## Model collaboration

Before projecting tools, `inspect_model_research_bootstrap(...)` checks the
machine bootstrap through a caller-owned resource resolver. The report exposes
the selected SDK entrypoints, missing project-relative resources, hard rules,
stop conditions, and completion contract. `ready_for_planning` never grants
execution authority; every report is fixed to `none_preflight_only`.
`build_bootstrapped_model_headless_plan(...)` then accepts only a Rust-bound,
blocker-free report whose workflow matches the collaboration session. It
returns the ordinary confirmation-aware plan and performs no dispatch.

The official Rust Headless SDK can expose a policy-filtered action catalog to
OpenAI Responses, OpenAI-compatible Chat, Anthropic, Gemini, or a canonical
JSON model gateway. Provider calls normalize into
`ModelWorkflowProposal`, then `build_model_headless_plan(...)` validates every
action and payload before any caller dispatches it.

```rust
use kyuubiki_headless_sdk::{
    ModelCollaborationSession, ModelProvider, build_model_collaboration_request,
    build_model_headless_plan, normalize_model_response,
};

let session: ModelCollaborationSession = serde_json::from_str(include_str!(
    "../../../schemas/examples.model-collaboration-session.json"
))?;
let request = build_model_collaboration_request(
    ModelProvider::OpenAi,
    session.clone(),
    serde_json::json!({"study": "thermal-screening"}),
)?;

// Send request instructions and tools with the caller-owned model client.
let proposal = normalize_model_response(ModelProvider::OpenAi, &session.session_id, &response)?;
let plan = build_model_headless_plan(&session, &proposal)?;
assert!(plan.ok);
```

The default catalog is service-only and read-only. Sensitive or destructive
actions must be enabled explicitly and still produce confirmation-gated plan
steps. The SDK owns no model credentials, billing, HTTP client, or direct
execution authority. See [Model Collaboration SDK](../../docs/model-collaboration-sdk.md).

After caller review, `execute_model_headless_plan(...)` and
`SessionModelActionDispatcher` provide the bounded bridge into the existing
Headless session. `build_model_plan_approval_request(...)` creates a read-only
review surface and `compute_model_headless_plan_digest(...)` binds the complete
plan. Every gated step must match an exact caller-issued `ModelPlanApproval` v2
with that digest; missing, stale, or mismatched approval rejects the entire plan
before network access. A caller-owned `ModelApprovalVerifier` must authenticate
that approval independently of model output. `ModelResearchExecutionReceipt`
retains the same digest, per-step authority, output, and bounded failures so
partial attempts cannot masquerade as completed research.

Synchronous `operator_task_execute` and `operator_task_batch_execute` actions
must publish identity-bound, complete, nonblocked results before the plan can
advance. Partial batches and nested pending Agent receipts stop the plan with
a v2 `failed` receipt; the problem step keeps its authority and raw output.
`operator_task_recovery_summary(...)` exposes blocked readiness repair actions.
After repairing the gate, explicitly execute a reviewed plan again rather than
inferring success or automatically resubmitting. Preparing tasks and submitting
asynchronous jobs remain separate from synchronous computation. Low-level
`ControlPlaneClient` methods intentionally return raw HTTP receipts: their
`Ok` does not certify task completion. See the
[completion gate reference](../../docs/headless-sdks.md#official-rust-model-task-completion-gate).

The native reference entry is
`examples/execute_model_research_plan.rs`. It reads a collaboration session,
canonical proposal, and caller-issued approval from project-relative JSON
files, uses `KYUUBIKI_BASE_URL` plus an optional `KYUUBIKI_ACCESS_TOKEN`, and
requires caller-owned `KYUUBIKI_APPROVAL_ID` and
`KYUUBIKI_APPROVAL_AUTHORITY` values before printing the retained execution
receipt. Its environment verifier is illustrative; production integrations
should implement `ModelApprovalVerifier` against their trusted policy or
credential boundary.

```rust
use std::time::Duration;

use kyuubiki_headless_sdk::{
    build_workflow_output_manifest, validate_workflow_result_against_graph, ControlPlaneClient, KyuubikiAgentClient, KyuubikiAuth,
    KyuubikiSession, RetryPolicy, SolverRpcClient, material_study_envelope_catalog_request,
    material_study_execution_plan_example, MaterialResearchBundle,
    WorkflowDatasetContract, WorkflowGraphDefinition, workflow_dataset_contract, workflow_dataset_value, workflow_defaults,
    workflow_edge, workflow_graph, workflow_node, workflow_operator_fetch_entry, workflow_port,
};

let cp = ControlPlaneClient::new("http://127.0.0.1:4000")?;
let health = cp.health()?;
let operators = cp.list_workflow_operators()?;
let structural_operators = cp.list_workflow_operators_with_query(Some(&[
    ("domain", "structural".to_string()),
    ("family", "solver".to_string()),
]))?;
let operator = cp.fetch_workflow_operator("solver.truss_2d")?;
let workflow_descriptor = cp.fetch_workflow_catalog_workflow("workflow.heat-to-thermo-quad-2d")?;
let material_envelope = material_study_envelope_catalog_request(None);
let material_envelope_job = cp.submit_workflow_catalog_job(
    material_envelope["workflow_id"].as_str().unwrap(),
    &material_envelope["input_artifacts"],
)?;
let material_plan = material_study_execution_plan_example();
assert_eq!(
    material_plan["schema_version"],
    "kyuubiki.material-study-execution-plan/v1"
);
let retained_json = std::fs::read_to_string("tmp/material-research-bundle.json")?;
let retained_bundle = MaterialResearchBundle::from_json_verified(&retained_json)?;

let rpc = SolverRpcClient::new("127.0.0.1", 5001);
let descriptor = rpc.describe_agent()?;
let release = rpc.release_operator_package_job("operator-job-42")?;

let auth = KyuubikiAuth::access_token("dev-token");
let session = KyuubikiSession::from_control_plane_with_auth("http://127.0.0.1:4000", Some(auth))?
    .with_solver_rpc("127.0.0.1", 5001);

let outcome = session.submit_and_wait(
    "truss_2d",
    &serde_json::json!({"model": {}, "case": {}}),
    Duration::from_secs(1),
    Duration::from_secs(60),
)?;

let agent = KyuubikiAgentClient::new(session);
let run = agent.run_study(
    "truss_2d",
    &serde_json::json!({"model": {}, "case": {}}),
    Duration::from_secs(1),
    Duration::from_secs(60),
    true,
)?;
let nodes_page = agent.browse_result_chunks(
    run.terminal["job"]["job_id"].as_str().unwrap(),
    "nodes",
    0,
    250,
)?;
// Alternative to run_study, not a resume operation: each call submits once.
// Only status/result reads share the retry budget. Reconcile a missing submit
// receipt before starting a new call; never replay an uncertain write.
let retried = agent.run_study_with_retry(
    "truss_2d",
    &serde_json::json!({"model": {}, "case": {}}),
    Duration::from_secs(1),
    Duration::from_secs(60),
    true,
    &RetryPolicy::default(),
)?;
let workflow_run = agent.run_workflow_catalog(
    "workflow.heat-to-thermo-quad-2d",
    &serde_json::json!({"thermal_case": {"loadcase": "baseline"}}),
    Duration::from_secs(1),
    Duration::from_secs(60),
    true,
)?;
let workflow_runtime = workflow_run.workflow_runtime.as_ref().unwrap();
for page in agent.iter_result_chunks(
    run.terminal["job"]["job_id"].as_str().unwrap(),
    "nodes",
    250,
    0,
    Some(2),
) {
    let page = page?;
    println!("{}", page["returned"]);
}

let dataset: WorkflowDatasetContract =
    serde_json::from_str(include_str!("../../../schemas/examples.workflow-dataset.json"))?;
dataset.validate()?;
let graph: WorkflowGraphDefinition =
    serde_json::from_str(include_str!("../../../schemas/examples.workflow-graph.json"))?;
graph.validate()?;

let built_dataset = workflow_dataset_contract(
    "dataset.demo/v1",
    "1.0.0",
    vec![workflow_dataset_value("thermal_case", "study_model", "json_object")],
);
let built_graph = workflow_graph(
    "workflow.demo",
    "Demo workflow",
    "1.0.0",
    vec!["input".into()],
    vec![
        workflow_node("input", "input").with_outputs(vec![workflow_port("case", "study_model/demo").with_dataset_value("thermal_case")]),
        workflow_node("output", "output").with_inputs(vec![workflow_port("case", "study_model/demo").with_dataset_value("thermal_case")]),
    ],
    vec![workflow_edge("edge-1", "input", "case", "output", "case", "study_model/demo").with_dataset_value("thermal_case")],
)
.with_dataset_contract(built_dataset)
.with_defaults(
    workflow_defaults()
        .with_cache_policy("cached")
        .with_orchestrated(false)
        .with_dispatch_policy("central_fetch")
        .with_placement_tags(vec!["cpu".into()])
        .with_required_capabilities(vec!["solver.thermal".into()]),
)
.with_dispatch_policy("central_fetch")
.with_operator_fetch_plan(vec![
    workflow_operator_fetch_entry("input", "input.demo")
        .with_package_ref("kyuubiki://operators/input.demo")
        .with_version("1.0.0")
        .with_integrity("sha256:demo")
        .with_cache_scope("agent"),
])
.with_placement_tags(vec!["mesh-enabled".into()])
.with_required_capabilities(vec!["artifact-cache".into()]);
built_graph.validate()?;
let output_manifest = build_workflow_output_manifest(&graph)?;
let validated_outputs =
    validate_workflow_result_against_graph(&graph, workflow_run.result.as_ref().unwrap())?;
```

### Parallel solves on Orchestra

Use `workflow_defaults().with_max_parallel_solves(2)` for a new graph, or set
`graph.defaults.max_parallel_solves` in JSON. The limit is per workflow (1 to
8); omission or 1 preserves serial execution. This is not a request to start
Agents. Node placement tags, capabilities and available slots still apply.

The [two-bar example](fixtures/parallel-bars.workflow.json) submits two axial
solves as **one job**, with a two-port output. Replace its test pool tags
`owned-live-owner` and `owned-live-peer` with your pool's tags, or omit the
tags to let Orchestra select eligible Agents. With a configured
`ControlPlaneClient` named `cp`:

```rust
let request: serde_json::Value = serde_json::from_str(
    include_str!("../fixtures/parallel-bars.workflow.json")
)?;
let graph: WorkflowGraphDefinition = serde_json::from_value(request["graph"].clone())?;
graph.validate()?;
let job = cp.submit_workflow_graph_job(&request["graph"], &request["input_artifacts"])?;
```

Orchestra processes one dependency layer at a time. Non-solve nodes run
serially, then ready solves run in bounded batches. An admitted batch drains
before the next one starts. Solve outputs are published in declaration order,
not network response order. To require a particular execution order, connect
the corresponding nodes with edges. The setting does not parallelize direct
single-Agent or local engine execution.

For an opted-in graph, `performance.parallel_solves` reports the configured
limit, number of multi-solve batches, largest batch and callback overlap in
milliseconds. This includes overlap **within** mapped solves, whose parent
duration already counts the batch once. Do not subtract the total overlap
from summed node durations. Callbacks include queue and RPC waits, so overlap
alone does not demonstrate simultaneous CPU use or a speedup.

Check `pair.thin.tip_displacement` and `pair.thick.tip_displacement` in the
completed artifacts against `F L / (E A)`: for the supplied inputs the expected
displacements are 4.76190476e-7 m and 2.38095238e-7 m. A cancelled job's
progress events are not a completed pair.

### Optional feedback in a custom pipeline

Wire one ordinary pass first. A pipeline can split, merge and branch without
any iteration. To repeat **part** of it, give the SDK a seed outlet, a
feedback outlet, an existing condition node and a hard round limit:

```rust
use kyuubiki_headless_sdk::{WorkflowGraphDefinition, WorkflowIteration};

let recipe: serde_json::Value = serde_json::from_str(
    include_str!("../fixtures/load-ramp.iteration.json")
)?;
let pipeline: WorkflowGraphDefinition = serde_json::from_value(recipe["graph"].clone())?;
let graph = pipeline.try_repeat_until(WorkflowIteration::new(
    ("start", "model"), ("ramp", "model"), "target", 3,
))?;
let job = cp.submit_workflow_graph_job(&serde_json::to_value(graph)?, &recipe["input_artifacts"])?;
```

The [source recipe](fixtures/load-ramp.iteration.json) is an authoring
example. Its `iteration` is not a server flag. From this SDK directory,
`cargo run --example workflow_iteration` prints the [compiled v1 request](fixtures/load-ramp.workflow.json).
Submit that request, or import its `graph` into Workbench and supply the
`start` input. Submitting the source graph alone runs just one pass.

```text
start.model -> ramp (force x 2) -> narrow -> solve thin  --+
                     |          -> wide   -> solve thick --+-> compare -> target
                     |                                                      | true  -> reached
                     +---- value -> pass_when <-----------------------------+ false -> gate
                                    | forwarded
                                    +-> next ramp (or exhausted on the last false)
```

Here the **model** feeds back, while the **paired displacements** control
the decision. With an initial 100 N and a thin-bar threshold of 0.3 µm,
the graph tests 200 N then 400 N. It reaches the target in round two and
skips the third pair. Starting at 25 N runs all three rounds and writes
`exhausted.pair` instead of `reached.pair`. A solver error does not count as
a false predicate. This example locates a threshold crossing at discrete
load steps, not the exact crossing load or numerical convergence.

- The condition must have both `if_true` and `if_false` wired. Only these
  exits may leave the region. The first true result reaches the original
  success path; only the last false result reaches the exhaustion path.
- Use one external seed port. The feedback outlet must be inside the
  condition's upstream pipeline and match the seed's artifact type, dataset
  binding and cardinality. Ordinary cycles and exports inside the body are
  rejected. Put reporting and side effects after the exits.
- The SDK expands 1–32 passes into an acyclic graph before submission.
  A unique ID per round keeps placement, fetch hints and checkpoints
  distinct. Limits apply before early exit: 2,048 nodes including maximum
  mapped cases, 4,096 edges. Only active branches dispatch work.
- `transform.pass_when` also works outside iteration. It forwards `value`
  when a `gate` artifact exists (even JSON false); an unselected branch
  emits no artifact. `transform.first_available` selects by input edge
  order, not by fastest completion.

### Programmable robust design studies

Use a [robust program](../../schemas/robust-workflow.schema.json) for a finite
search over **design × load case × sample**. This is an SDK-level study, not
a new solver or an Orchestra endpoint. Each stage compiles to ordinary
`kyuubiki.workflow-graph/v1` input, mapped solve and output nodes. A batch
carries up to 32 points, and each downstream stage receives its own point's
upstream metrics. The host grants operator IDs and a total solve budget;
Orchestra owns placement. Parallelism is a limit, not a machine count.

Start with the [beam](fixtures/robust-cantilever.workflow.json) or the
[two-stage gauge](fixtures/robust-bar-chain.workflow.json). In Rust, given
the JSON bytes `source` and a configured `ControlPlaneClient` named `cp`:

```rust
use kyuubiki_headless_sdk::workflow_optimization::Program;
let program: Program = serde_json::from_slice(source)?;
let study = program.compile(&["solve.beam_1d", "solve.bar_1d"], 612)?;
println!("{:?}", study.preview()); // no I/O
let report = study.run(&cp)?;
for &index in &report.winners {
    let best = &report.designs[index - 1]; // IDs start at 1
    println!("{:?} {:?}", best.selection, best.worst);
}
```

- **Inputs.** `variables` are Cartesian axes. Each level binds a numeric
  record, so density and modulus can be one material choice, or width and
  thickness can be paired instead of crossed. All levels of an axis must
  bind identical keys. `cases` supply the per-load parameters. Names are
  case-sensitive. Bindings cannot shadow each other.
- **Uncertainty.** Sample 0 is nominal. For each independent band, both ends
  and any strictly increasing normalized `interior` fractions in (-1,1) are
  crossed. Do not count the all-zero vector twice. Each sample uses
  `center + factor * radius`; for `fraction`, multiply the radius by
  `abs(center)` as well. Radii use the nominal environment. A corner grid
  does not certify the interior for non-monotone models.
- **Expressions.** A number is literal; a string references a binding;
  `{"op":"div","args":["width_um",1000000]}` converts a declared width to
  metres. Use `add/mul/min/max` (2–16 args), `sub/div` (2), or
  `abs/neg/sqrt` (1). Ordered `derived` bindings precede the solver stages.
  In a model, only `{"$expr": ...}` leaves are numeric substitutions. A
  later stage may use `"cal.tip_displacement"` if `cal` requested that
  field. Use the solver's units; unit strings label results, not conversions.
- **Decisions.** All `le` and `ge` constraints must pass on every sampled
  point. A negative signed margin fails; there is no hidden epsilon. Each
  constraint retains its own smallest-margin witness and limit. The
  objective minimizes the largest value or maximizes the smallest value.
  Ties retain all design IDs. Infeasible means a complete run with no
  winners; a failed job, missing field, mismatched input or broken join
  returns an error instead. Equality or one adjacent float from a limit
  triggers an advisory via `ConstraintResult::at_numeric_boundary`.
- **Limits.** At most 4,096 designs, 8 bands, 256 deviation combinations,
  8 stages, 16 metrics per stage, 32 constraints, and 65,536 total solves.
  Compilation checks symbol scope and known arithmetic, not the physical
  validity of arbitrary operator models. The caller must still approve
  models, units and resources before dispatch.

Run these examples from the repository root. Only `run` and `resume` below
need a running orchestration service. The example accepts only an explicit
HTTP loopback address, and only the two demonstrated operator IDs.

```text
cargo build --manifest-path sdks/rust/Cargo.toml --example robust_workflow --locked
sdks/rust/target/debug/examples/robust_workflow check sdks/rust/fixtures/robust-cantilever.workflow.json 612
sdks/rust/target/debug/examples/robust_workflow run sdks/rust/fixtures/robust-cantilever.workflow.json 612 http://127.0.0.1:4000 tmp/beam-run
sdks/rust/target/debug/examples/robust_workflow audit tmp/beam-run
sdks/rust/target/debug/examples/robust_workflow rescore tmp/beam-run revised.json tmp/review.json
```

Use an existing parent directory and a **new** run directory. For
`revised.json`, change only `constraints` or `objective` in a copy of the
original program. For example, append
`{"id":"as_built","value":"h_um","relation":"le","limit":5000,"unit":"um"}`
to the sample constraints. The new winner should be D5 instead of D4.
`rescore` reads all original replies and verifies the original observations
and report. It creates a separate decision with both program digests and
the source report digest, never a new solve receipt.

After a client interruption, use `resume` with the **same arguments** as
`run`. It replays completed batches, polls known job IDs and submits only
the unstarted tail. An intent without a job ID, inconsistent archive or
unavailable job stops the run. Reconcile with Orchestra; do not delete an
intent to force a retry. Use one writer per run. The journal is for trusted
local data; replay checks consistency, not authenticity. `Plan::run_with`
provides submission and observation hooks for other storage policies.

The [full reproduction grid](fixtures/robust-cantilever-500.workflow.json)
is a separate input, not saved results: two grades crossed with 250 paired
sections. Use `check` with an explicit 25,500-solve budget. The reference run
has 797 graph jobs; 338 nominal and 218 robust passes. The minimum upper mass
is 34.906464 g at D144 (A, 12.839 × 5.000 mm). Its deflection reserve is only
0.0481 µm. Modify the displacement limit from 1 to 0.99 mm and rescore:
206 designs remain and D163 (13.000 × 4.999 mm) wins at 35.336304 g. These
numbers are for this grid and idealized beam model, not a manufacturing or
experimental guarantee.

For optional model planning, `model_driven_cantilever robust-plan NEW_DIR`
also writes `robust-workflow.json`. This planning command uses a model
API. To convert an existing four-point proposal without contacting a model,
run `model_driven_cantilever robust-workflow PROBES_JSON NEW_FILE`. Only
validated dimensions enter the fixed example; never dispatch an unreviewed
model response. The full study is independent of the proposal.

### Stepped beam: distributed thermal, static and modal checks

Start with the [12 reviewed sections](fixtures/coupled-step-grid.json) rather
than a provider account. Commands below assume the repository root, an existing
`tmp` parent and fresh output names. The first three do not call an Agent.

```text
cargo build --locked --release --manifest-path sdks/rust/Cargo.toml --example model_driven_cantilever --example robust_workflow
sdks/rust/target/release/examples/model_driven_cantilever coupled-workflow sdks/rust/fixtures/coupled-step-grid.json 8 tmp/steps.json
sdks/rust/target/release/examples/robust_workflow check tmp/steps.json 7020
```

The 200 mm cantilever is two 100 mm sections of common depth. The bar
conduction stage supplies a **temperature difference** in K across the depth,
not a gradient in K/m, to the thermal beam. The frame checks the first unloaded
in-plane frequency separately. Loads of 1, 2, 3 N each have a nominal point
and 64 extremes (both widths, depth, modulus, conductivity and common service
factor). The mass objective is the upper mass; compare equivalent widths by
section label, not by local design number. These two synthetic grades are not
certified materials. All constraints are explicit in the generated program.

With a configured **test** Orchestra and eligible Agents:

```text
sdks/rust/target/release/examples/robust_workflow run-distinct tmp/steps.json 7020 http://127.0.0.1:4000 tmp/steps-run
sdks/rust/target/release/examples/robust_workflow audit-distinct tmp/steps-run
python3 scripts/verify-coupled-cantilever.py --check tmp/steps-run
```

- `Plan::run_distinct_with` is opt-in for deterministic, interchangeable
  solvers only. It shares exact evaluated numeric inputs **within a stage**
  after binding upstream outputs. No approximate matching or cross-run cache.
  It charges the full logical budget even when reusing a solve. The 12 designs
  produce 2,340 observations: 7,020 logical steps, 2,706 submitted in 87 jobs
  versus 222 jobs with ordinary `run`. Compare observations and ranks, not
  job IDs. Do not share stateful, stochastic or side-effecting operators.
- Use `resume-distinct` with the same arguments after interruption. A partially
  started wave, missing ticket prefix or an intent without a job ID needs
  reconciliation; no automatic re-POST. Use one writer. `audit-distinct` is
  offline. Plain `resume`, `audit` and `rescore` do not accept shared archives.
- Optional `coupled-plan NEW_DIR` asks a model only for section coordinates.
  `coupled-challenge REPORT NEW_DIR` passes rounded margins to propose two
  bounded perturbations. See the [frozen challenge](fixtures/coupled-step-challenge.json):
  50 and 600 basis points mean +0.5% force and +6% heat. Use
  `challenge-workflow GRID N CHALLENGE NEW_FILE` for independent increases,
  `combined-workflow GRID N CHALLENGE NEW_FILE` for simultaneous increases.
  The host owns the mapping, constraints, approved IDs and budget. Planning
  needs explicit provider configuration; replay, verification and all the
  commands shown above need no model API.

**Larger studies.** The grid generator below enumerates two grades, widths of
6 to 24 mm in 0.25 mm steps (root at least as wide as tip), and depths of 4 to
5 mm in 0.25 mm steps. It is independent of any model proposal.

```text
python3 scripts/verify-coupled-cantilever.py --screen tmp/screen
python3 scripts/verify-coupled-cantilever.py --combined --challenge sdks/rust/fixtures/coupled-step-challenge.json --screen tmp/front
python3 scripts/verify-coupled-cantilever.py --modal B-20000-18250-4750
```

For a native sweep use `model_driven_cantilever coupled-all I/N 128 LANES
LOOPBACK:PORT AGENT_ID OUT_DIR/part-III.json` on each host for its disjoint
indices (one-based, e.g. 1/64; 1 to 4 lanes). Each lane reuses a bounded
`SolverRpcSession`; transport failure closes it and does not retry a call.
Run `coupled-boundaries LOOPBACK:PORT AGENT_ID NEW_FILE` once per build.
Pass all shard directories to `--shards` and the probe files to
`--boundaries`. Use `coupled-shard` instead for an eight-call extreme
screen without individual verdicts or boundary probes. Do not mix modes.
`Plan::probe_with` and `probe_grid_with` validate local inputs and readouts,
but do not make Orchestra receipts. Retain section digests and summaries;
this is not an archive of every raw field. The full 64-way study makes
millions of calls; check one small group first.

**Solid follow-up.** For each `solid-I.json` generated under `tmp/front`,
use `coupled-solid GRID MESH NU LOOPBACK:PORT AGENT_ID NEW_FILE`. Use separate
files; mesh syntax is `NxK` (width factor and depth divisions both K)
or `NxWxD` (independent), followed by optional
`q` (quarter symmetry), `g` (axial grading), `s` (shoulder grading, requires
`qg`). Each row includes mechanical mean, center and sampled peak; only
the **area mean** has an additional clamped thermal projection.

- Supply `--combined --challenge CHALLENGE --solid-front FILES...` to the
  Python checker with 32x2qg, 64x2g, 64x2qg at 0.30 and 64x2qg at 0.27
  and 0.33. The full model and quarter model have different transverse
  resolution, not just different symmetry.
- `--refined-solid` additionally requires 96x2qg and 64x2qgs at 0.27,
  plus 96x2qgs at 0.27 and 0.33. For `--solid-corners FILES...`, add
  96x2qgs:corners runs at 0.27, 0.30, 0.33 for every tier (up to 12 stepped
  sections per input). These cover nominal dimensions and all eight width
  and depth corners at low modulus and conductivity. Two repeated inputs
  per section must match the earlier replies.
- To isolate directional sensitivity, run each tier at Poisson ratio 0.27
  with `32x2x2qgs`, `32x3x3qgs`, `64x2x2qgs`, `64x3x2qgs`, `64x2x3qgs`,
  `96x2x2qgs` and `128x2x2qgs`. For these stepped, quarter-symmetric beams
  N is the axial count, W gives 4W root and 2W tip cells across the modeled
  half-width, and D divides the half-depth. Pass all seven series to
  `--combined --challenge CHALLENGE --axis-solid FILES...`. The verifier
  requires all sections exactly once per mesh. It compares the most adverse
  sampled mean with the limit and reports signed changes between meshes.
  Raw `energy_j` is mechanical energy for the modeled quarter at the base
  load. `mechanical_full_energy_j` accounts for symmetry and the squared
  challenge force ratio. Neither includes thermal strain energy. Optionally
  add `--repeat-axis-solid FILES...` for an exact cross-platform comparison
  on a subset of the same sections. Use one platform per set. Each repeated
  section needs all seven meshes. This checks the complete decoded result
  rows, including input digests, not timing or the host-specific envelope.
- To check interaction, add `--joint-axes` and supply four more meshes in
  each ladder: `64x3x3qgs`, `96x3x2qgs`, `96x2x3qgs` and `128x3x2qgs`.
  The interaction diagnostic at 64 is the simultaneous change minus the
  sum of the two separate changes. A small interaction does not bound
  the error at higher resolutions. With `--joint-axes` the optional
  `--solid-corners FILES...` takes **64x3x3qgs:corners** at 0.27, 0.30 and
  0.33, not the earlier 96x2 corner series. The repeated lower corner at
  0.27 must match the joint ladder. The reported margin uses the largest
  sampled displacement, not the last mesh or a presumed worst corner.
- Only under the prescribed linear temperature profile and homogeneous
  isotropic linear elasticity does mechanical reciprocity give the thermal
  contribution to the mean. Boundary work and a separate volume integral
  check that readout, not a fully coupled 3-D temperature or stress field.
  Keep the 1-D stress, frequency and thermal checks distinct. A change across
  sampled meshes is not an error bound. No fillet, damage, fixture compliance
  or physical data is modeled. The shortlist is not a global 3-D optimum.

### Portable workflow regression

The shared [v1 rules](../../schemas/workflow-regression-gate.schema.json)
contain thresholds, branch exceptions and case inputs. Try the
[three load cases](fixtures/load-ramp.gate.json) in the Workbench gate
editor, then export a [suite](../../schemas/workflow-regression-suite.schema.json)
from a migration preview. Each ordered pair contains the original and proposed
executable workflow graphs. No UI or Leselang dependency is required to run it.

```rust
use kyuubiki_headless_sdk::{ControlPlaneClient, workflow_regression::RegressionSuite};

let suite: RegressionSuite = serde_json::from_slice(&std::fs::read("workflow-regression-suite.json")?)?;
suite.validate()?; // preflight only, no jobs
let client = ControlPlaneClient::new("http://127.0.0.1:4000")?;
let report = client.run_workflow_regression(&suite)?;
if !report.passed {
    return Err("migration blocked".into());
}
```

From this SDK directory, build with `cargo build --locked --example workflow_gate`.
Run `target/debug/examples/workflow_gate <orchestra-url> <suite.json|->`
with a file or stdin. This submits two **real** jobs per workflow and case.
The [report](../../schemas/workflow-regression-report.schema.json) goes to
stdout: exit 0 for all pass, 2 for a completed batch with blocks, 1 for
invalid or interrupted runs. Never auto-retry an uncertain submission.
Compare outcomes, not job IDs, across runs. Reports cannot authorize writes.
See the [worked example](../../docs/tutorial-composite-workflow.html#portable-gate).

### Conditional case batches on Orchestra

Submit [adaptive-bars.workflow.json](fixtures/adaptive-bars.workflow.json)
using the parallel-solves submission code, changing only the fixture path. The graph
expands `input_artifacts.first.axes[0].values` into axial bar models,
solves them, joins by case ID and scores the results. It chooses the highest
tip displacement at or below 0.3 micrometres (the smallest qualifying area
in this example). A second **predeclared** sweep runs only if the first has
no qualifying case. This is early stopping, not a global optimum.

| First areas (m²) | Retry areas (m²) | Solves | `decision.score` |
| --- | --- | ---: | --- |
| 0.005, 0.010 | 0.012, 0.016, 0.020 | 5 | `retry_1`, 0.016 m², 0.297619 µm |
| 0.005, 0.010, 0.020 | 0.016 | 3 | `first_2`, 0.020 m², 0.238095 µm |
| 0.005 | 0.010, 0.012 | 3 | `selection_ready: false`, `best: null` |

To author a mapped solve, use
`workflow_node("solve_first", "solve").with_operator_id("solve.bar_1d").try_with_case_map(8, vec!["tip_displacement".into()])?`.
Declare a collection input and a joined output as in the fixture, **not**
the model and result ports of one Agent invocation.

- The single incoming collection carries `case_count` and ordered `cases`
  with unique explicit `id` and object `model`. The graph owns the operator,
  placement and capabilities. Only the model goes to the solver.
- Each map declares `max_cases` (1–32) and 1–16 distinct finite numeric
  result fields at the top level. The graph budget counts each map at its
  maximum (2,048 total nodes); each case list is limited to 8 MiB. Batches
  share `defaults.max_parallel_solves`. A failed solve or missing metric
  fails the map rather than ranking an incomplete set.
- To gate `transform.expand_parameter_sweep`, wire both `plan` and `gate`.
  The presence of the connected condition output enables the sweep, not
  its boolean value. Connect `if_false` for a retry on failed selection.
- Inspect `result.artifacts["decision.score"]` and
  `result.performance.parallel_solves.case_maps`. A skipped map has no
  metrics entry. Counts describe logical cases, not new RPCs: recovery may
  reuse verified case checkpoints bound to the same ordered plan.

Highlights:

- jobs/results/export control-plane surface
- operator catalog listing, filtering, and descriptor fetch
- workflow catalog descriptor fetch plus auto graph resolution for catalog runs
- material envelope catalog workflow helper for Rust automation clients
- material study execution plan contract fixture for schedulers that need to
  inspect `--plan-study`-style output before solver dispatch
- retained material research bundle validation for native CI, agents, and CLIs,
  including real-solver authority, ranked evidence, quality-gate, confidence,
  and screening-readiness consistency checks
- expanded solve-kind coverage across structural, thermal,
  thermo-mechanical, and electrostatic study families
- workflow graph and dataset contract typed structs with validation
- distributed workflow execution-hint fields for dispatch policy, operator fetch
  plan, placement tags, and required capabilities
- workflow builder helpers for graph, node, edge, port, and dataset assembly
- workflow output manifest and result validation helpers
- direct solver-RPC client
- high-level `KyuubikiSession` for batch submit and wait loops
- `KyuubikiAgentClient` for run-study, workflow-run, and chunk-browse flows
- retry, failure classification, and chunk iteration helpers
- reusable `KyuubikiAuth` plus more explicit error variants
- embedding-friendly API for headless agents and CLIs
- provider-neutral model collaboration with context redaction, constrained
  tool projection, response normalization, and confirmation-gated planning
- caller-verified research result handoff that binds a `ready_to_validate`
  frontier to its result receipt and workflow graph, with optional screening
  bundle validation and no qualification overclaim

Example:

- Run from [run_study.rs](examples/run_study.rs)
- Material envelope workflow example:
  [run_material_envelope.rs](examples/run_material_envelope.rs)
- Material study execution-plan example:
  [plan_material_study.rs](examples/plan_material_study.rs)
- Material research bundle validation example:
  [validate_material_research_bundle.rs](examples/validate_material_research_bundle.rs)
- Typical invocation:
  `cargo run --manifest-path sdks/rust/Cargo.toml --example run_study`
- Material envelope invocation:
  `cargo run --manifest-path sdks/rust/Cargo.toml --example run_material_envelope`
- Material study plan invocation:
  `cargo run --manifest-path sdks/rust/Cargo.toml --example plan_material_study`
- Material research bundle invocation:
  `cargo run --manifest-path sdks/rust/Cargo.toml --example validate_material_research_bundle`
- Validate a generated bundle:
  `cargo run --manifest-path sdks/rust/Cargo.toml --example validate_material_research_bundle -- tmp/material-research-bundle-composite.json`

The bundle example calls `MaterialResearchBundle::from_json_verified(&text)`
against the original file. It checks structure and all four embedded artifact
digests without re-encoding JSON. v1 ignores formatting whitespace outside
strings but retains key order, numeric tokens and escape spelling. The regular
`validate()` method checks in-memory metadata only. Digest agreement detects
content drift, not producer authenticity, whole-bundle metadata integrity or
physical qualification. Verification describes only the imported document and
does not survive edits to the returned mutable object. See the
[import regression](../../reports/material-research-bundle-import-20261008.md).

Additional checks:

- Research bundle integrity regression:
  `cargo test --manifest-path sdks/rust/Cargo.toml --test material_research_bundle_integrity`
- Smoke test:
  `cargo test --manifest-path sdks/rust/Cargo.toml --test smoke`
  `cargo test --manifest-path sdks/rust/Cargo.toml --test workflow_contracts`
  `cargo test --manifest-path sdks/rust/Cargo.toml --test workflow_builders`
  `cargo test --manifest-path sdks/rust/Cargo.toml --test model_collaboration`
  `cargo test --manifest-path sdks/rust/Cargo.toml --test model_research_bootstrap`
