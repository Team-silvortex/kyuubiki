# Headless SDKs

Kyuubiki now ships a dedicated `sdks/` top-level directory for protocol-first,
headless integrations. [Compare callbacks and optional Lese](book-ch06-sdk-surfaces.html#choose-control).

To [accept a draft](tutorial-headless-rust.html#study-return), the SDK submits a new job once.
To [continue a paused graph](tutorial-headless-rust.html#study-session), use the Rust
[study session API](../sdks/rust/src/study_session.rs) on the original Orchestra.
Reconcile the full receipt before advancing. Neither path requires a Lese VM.

## Why these SDKs exist

The browser workbench is becoming a powerful editor and operator shell, but AI
models and automation systems should not need to drive a GUI to use Kyuubiki.

The headless SDK layer gives them a cleaner tool surface:

- discover the running deployment
- inspect protocol compatibility
- submit FEM jobs
- poll job state
- describe reachable solver agents
- talk directly to solver RPC agents when the control plane is optional
- build a machine-readable Rust execution plan before running a workflow
- start concrete material-research examples without opening the workbench

Headless SDK is a product philosophy and contract layer, not one executable,
one CLI, or one language binding. The SDKs are peer clients of the backend
service contract. They do not depend on Workbench state, WebView lifecycle, or
GUI automation hooks. The GUI uses the same backend HTTP contract through a
configurable transport target, so a feature is considered headless-ready only
when it is reachable without clicking a UI.

The Workbench TypeScript client follows the same rule internally. Its API core
can run outside a full browser `window`, resolves backend targets explicitly,
and reads only a lightweight in-memory secret store for operator tokens. That
keeps GUI convenience code separate from the service contract that headless
SDKs depend on.

Authentication descriptors in the Rust, Python, and Elixir SDKs retain their
simple constructor APIs, but their debug, `repr`, and `Inspect` forms never
render the credential value. Header names and token values are validated before
network I/O; empty values, control characters, embedded whitespace, oversized
values, and CRLF injection fail without echoing the rejected secret. The native
Rust service executor follows the same rule and exposes only whether a token is
configured in debug output. These are logging and transport boundaries, not a
credential persistence mechanism; callers still own secure token acquisition
and lifetime.

Rust Headless operator-task preparation also verifies that the TaskIR summary,
execution preview, and `kyuubiki.headless-operator-task-provenance/v1` profile
describe one digest-bound task. Profile tamper or summary/preview drift fails
before dispatch. Engine solver outputs follow the adjacent
`kyuubiki.engine-solver-provenance/v1` contract: canonical result content is
bound to SHA-256, the expected operator identity, and result type, and can be
checked with `verify_solver_result_provenance` before durable retention.

## Language targets

The official SDK families are expected to stay peer implementations over the
same protocol and data contracts:

- Rust: distributed as native crates and `cargo install` tools for engine-side
  embedding, solver agents, installers, local automation, and high-confidence
  reference runners.
- Elixir: distributed through Mix for orchestration, workflow composition,
  control-plane integrations, and fast functional iteration around operator
  descriptions.
- Python: distributed through pip for research scripts, notebooks, data
  analysis, optimization loops, and lab automation.

Domain CLIs such as `kyuubiki-material-explore` are reference runners built on
top of the SDK contracts. They are intentionally not the universal headless
gateway. External users should be free to write their own wrappers, pipelines,
build systems, and research harnesses on top of the same schemas.

The stable headless surface is the contract set: task and workflow envelopes,
operator descriptors, result bundles, report schemas, review records,
materialization plans, lineage metadata, and execution status semantics.

Repository development and research automation should enter that surface from
one command family:

```bash
cargo kyuubiki headless templates
cargo kyuubiki headless init --template direct_heat_bar --out workflow.json
cargo kyuubiki headless run workflow.json --json
```

Run these commands from the repository root. The repository-local Cargo alias
and `scripts/kyuubiki` compatibility shim both enter the same native Rust
runner. Do not assemble a `cargo run -p ... --bin ...` command in automation:
that leaks workspace layout into research projects and can select the wrong
binary or working directory.

The Rust CLI keeps preview and research execution distinct. `--execute` always
requires an explicit `--executor`; it never silently selects `mock`.
`--execution-posture research` accepts only the `service` executor because
`mock` and the browser-capable `hybrid` path cannot provide a no-mock
guarantee. Local material exploration is a separate native reference runner:
its artifacts carry `kyuubiki.execution-authority/v1` and identify the linked
Rust solver kernels as the result source.

`headless run --json` also keeps machine output complete on failure. Once run
options are parsed, document decode, material-report validation, executor
selection, executor compatibility, and endpoint configuration failures emit a
`kyuubiki.headless-execution-run/v1` report to stdout and to `--report-out`
when requested. The process still exits nonzero and writes the compact
`kyuubiki.headless-cli-error/v1` diagnostic to stderr. The run report uses
`status: invalid`, retains validation issues, and exposes the stable reason in
`execution_summary.failure`; automation no longer has to infer failure from an
empty JSON file. Runtime failures use the same run-report envelope with failed
step evidence. A decoded batch that fails contract validation is rejected before
dry-run preview or any mock, service, or hybrid executor call, with
`executed_step_count: 0` and an empty `steps` array.

Output failure is separate from calculation failure. If a requested report file
cannot be published, `--json` still emits the available run report to stdout,
provided stdout itself remains writable, and exits nonzero with stderr code
`report_output_failure`, stage `artifact_output`, and `retryable: false`. The
report retains its actual completed, failed or invalid state. Do not rerun the
workflow just because saving failed; inspect the receipt and recover the same
accepted job/result. See [native CLI output publication](#native-cli-output-publication).

Derived artifact construction is a separate post-run phase. Material-report or
research-evidence generation errors retain the actual run receipt on writable
stdout, exit nonzero and emit `report_generation_failure`, stage `artifact_output`,
with `retryable: false`. The existing `report_output_failure` still means file
publication failed. A successful run report does not establish a successful study:
consume the CLI exit status and diagnostic, and verify the requested artifacts.
See [post-run artifact generation](#post-run-artifact-generation).

Retry safety remains narrower than error reporting. The service `job_wait`
path can resume polling the same accepted `job_id` under a bounded server
deadline. The CLI does not replay an entire workflow automatically, because a
blind replay could duplicate non-idempotent submissions or side effects.
Legacy or third-party workflow documents with a fixed polling budget can use
an explicit per-run override without duplicating a large input artifact:

```bash
cargo kyuubiki headless run workflow.json --execute --executor service \
  --api-base-url http://127.0.0.1:4000 --job-wait-timeout-ms 1200000
```

The override rewrites every `job_wait` in the in-memory execution batch, never
shrinks an existing `max_total_timeout_ms`, and records the change in run
warnings. It does not mutate the source document or either server-side timeout.

Iterative research must also prove that each round changed the intended
physical input. Use a guarded `kyuubiki.headless-parameter-patch/v1` document
instead of ad-hoc text replacement or rebuilding a large workflow in a shell
script:

```bash
cargo kyuubiki headless validate workflow.json \
  --parameter-patch schemas/examples.headless-parameter-patch.json --json
cargo kyuubiki headless run workflow.json \
  --parameter-patch schemas/examples.headless-parameter-patch.json \
  --execute --executor service --execution-posture research --json \
  --report-out round-2-run.json
```

Every change targets an existing zero-based JSON Pointer below
`/steps/<index>/payload/...` and includes both `expected` and `value`. The SDK
rejects missing paths, duplicate paths, workflow or template mismatches,
baseline drift, no-op replacements, and attempts to alter actions, risk, or
document identity. Patch documents are bounded to 8 MiB, and mismatch errors
fingerprint rather than echo compound or string values. Application is atomic.
A successful call returns a
`kyuubiki.headless-parameter-patch-receipt/v1` record with canonical before and
after SHA-256 fingerprints over execution content; diagnostic warnings are
excluded so provenance text cannot change physical-input identity. CLI runs
retain the same receipt fields in a batch warning and can write the structured
receipt with `--parameter-patch-receipt-out`. `inspect`, `validate`, `render`,
`plan`, and `run` all apply the same patch path, so preflight and execution
cannot silently observe different rounds.

For a retained research loop, add a
`kyuubiki.headless-research-round-spec/v1` document. It names the round and
iteration, binds the intended workflow, and selects numeric domain results
through canonical JSON Pointers. Research support artifacts are bounded to
16 MiB before decoding:

```bash
cargo kyuubiki headless run round-1.batch.json \
  --execute --executor service --execution-posture research \
  --research-round-spec round-1.spec.json \
  --research-round-out round-1.evidence.json \
  --report-out round-1.run.json

cargo kyuubiki headless run round-1.batch.json \
  --parameter-patch round-2.patch.json \
  --parameter-patch-receipt-out round-2.receipt.json \
  --execute --executor service --execution-posture research \
  --research-round-spec round-2.spec.json \
  --previous-round-evidence round-1.evidence.json \
  --research-round-out round-2.evidence.json \
  --report-out round-2.run.json
```

The resulting `kyuubiki.headless-research-round-evidence/v1` artifact is
emitted only when every batch step completed through the service executor and
every declared metric resolved to a finite number below
`/steps/<index>/result_preview/result/...` or `/metrics/...`; job progress,
status, and echoed inputs cannot qualify as domain measurements. Iteration 2
and later additionally require
contiguous previous evidence and a patch whose before/after fingerprints match
the previous/current batch. A repeated batch, skipped round, mock result, stale
patch, missing metric, or literal `n/a` therefore fails qualification instead
of becoming a misleading success table.

#### Research plan preflight

Rust consumers can explicitly validate the effective, already patched batch
before passing it to an executor:

```rust
validate_headless_research_round_plan(
    &effective_batch,
    &round_spec,
    patch_receipt.as_ref(),
    previous_evidence.as_ref(),
)?;
```

The public SDK function checks the batch/spec contract, workflow identity,
zero-based metric step positions, baseline restrictions and continuous lineage.
Round 1 cannot carry a previous round or patch receipt. Later rounds require
structurally valid service evidence, a different round ID, the next iteration,
and a guarded patch linking the previous batch hash to the effective current
batch hash. Validate after all physical-input overrides; a receipt that no
longer targets that effective batch is rejected. First-round preflight does not
compute an unused batch hash. The function borrows its inputs and never executes
a task or builds evidence.

The native example CLI performs these checks when `run` requests research-round
evidence, before constructing its service executor or issuing workflow requests.
Rejection is non-retryable `research_round_validation` at `research_round`, with
an invalid zero-step run receipt. Invalid pointer or file-label text cannot turn
it into job-timeout recovery. A separately requested failure run file or an
already applied patch receipt can still be written; this is not a no-file-write
promise. Original input/previous evidence and prior derived evidence are retained.

Preflight can reject a missing step but cannot predict a missing/non-numeric
result field, authenticate a prior evidence producer or qualify material physics.
Those runtime result gates and explicit post-run recovery remain necessary.
Direct SDK execution does not implicitly invoke this optional research policy;
callers opt in before dispatch. Evidence building reuses the same static target
and lineage checks and still validates the actual completed report and metrics.
See [research preflight regression](../reports/headless-research-preflight-20261007.md).

Qualified rounds can be exchanged as a self-contained `.kcore` research
series. Bind the latest `evidence.research-round` entrypoint with the
`headless-research-round` KCore contract, and include each round's
`workflow.execution-batch` and `evidence.execution-run` plus every later
round's `workflow.parameter-patch`. The native KCore exporter and verifier
recompute report and batch identities, walk the complete ancestry, and replay
each patch against the previous batch. A structurally valid archive with a
missing or stale research artifact is therefore rejected. See
[kcore-exchange-format.md](./kcore-exchange-format.md#headless-research-round-profile).

Use the native packaging helper instead of assigning those fixed fields by
hand:

```bash
cargo kyuubiki kcore research-export research-series.json \
  --out thermal-research.kcore
```

`research-series.json` follows
`kyuubiki.kcore-headless-research-series/v1`: round one lists its effective
batch, run report, and evidence; each later round lists the same three files
plus its guarded parameter patch. The builder fixes all KCore roles, schema
references, contract bindings, and the latest evidence entrypoint.

A repeated workflow with identical before/after payloads is not a research
iteration even if every process exits zero. Research-loop qualification should
require a distinct patch receipt and should read domain-specific result fields
such as `max_temperature`, `max_stress`, or ranked workflow artifacts instead
of filling unrelated material or electrostatic columns with `n/a`.

Fixed material reports require their built-in physical input profiles, not just
consistent duplicated properties. Dielectric `research.relative_permittivity`
is dimensionless and element `permittivity` is absolute F/m, but synchronizing
both after an edit does not authorize reuse of original report constants. For
changed inputs, use a custom research spec or a supported materialized report.

Service execution retries only transient TCP connection failures that happen
before any request bytes are written. Interrupted writes and response failures
are never replayed automatically, so POST-based job submission remains
at-most-once from the Headless client's perspective.

Coupled multiphysics routes are discoverable through the Rust SDK's
`coupled_workflow_catalog()`, `find_coupled_workflow()`, and
`search_coupled_workflows()` APIs. The catalog is projected from protocol-owned
descriptors, so SDK callers receive the same source artifact, result artifact,
physical-domain, and bridge-operator contracts that the engine dispatches.

The Rust headless SDK now exposes a machine-readable surface index through
`headless_sdk_surface_manifest()` under `workers/rust/crates/headless-sdk`.
Treat that manifest as the compact source-of-truth for headless capability
families: contracts, execution planning, direct FEM routes, templates, Operator
TaskIR, material research, retained research artifacts, and workflow dataset
preflight. The same manifest now includes a model-collaboration area that
projects the authoritative action catalog into OpenAI, Anthropic, Gemini, and
canonical tools, then compiles untrusted proposals back into the existing
Headless execution plan. See [model-collaboration-sdk.md](./model-collaboration-sdk.md).
This is separate from the Rust-only operator SDK used to author and package new
operators.

Minimal end-to-end examples:

- [sdks/python/examples/run_study.py](../sdks/python/examples/run_study.py)
- [sdks/elixir/examples/run_study.exs](../sdks/elixir/examples/run_study.exs)
- [sdks/rust/examples/run_study.rs](../sdks/rust/examples/run_study.rs)
- [sdks/python/examples/execute_operator_task_batch.py](../sdks/python/examples/execute_operator_task_batch.py)
- [sdks/elixir/examples/execute_operator_task_batch.exs](../sdks/elixir/examples/execute_operator_task_batch.exs)
- [sdks/rust/examples/execute_operator_task_batch.rs](../sdks/rust/examples/execute_operator_task_batch.rs)

The operator task batch examples read files shaped like
[schemas/examples.operator-task-batch.json](../schemas/examples.operator-task-batch.json).
The intended producer is the workflow transform
`transform.compose_quality_execution_batch`, which turns expanded optimization
cases into language-neutral TaskIR envelopes.

Rust SDK dry-run and mock execution previews verify TaskIR before dispatch.
Failures expose both a human-readable `error` and a stable `error_code`, such
as `operator_task_digest_mismatch`, `operator_task_mirror_mismatch`, or
`operator_task_execution_abi_mismatch`, so automation can branch before
contacting an orchestra or solver agent. A digest-valid TaskIR can still be
rejected as `operator_task_admission_rejected`: digest integrity does not make
an authority downgrade, mismatched central package identity, offline
Orchestra fetch, unsupported cache scope, or malformed routing list safe.
Successful previews include a
`kyuubiki.operator-task-admission/v1` report. The same report shape is produced
by the Elixir control plane and enforced again by the Rust Agent before package
resolution or engine execution, so Headless preflight cannot silently weaken
the runtime boundary.

### Native batch completion gate

The Rust native batch executor under `workers/rust/crates/headless-sdk` separates
HTTP delivery from task execution. `operator_task_execute` validates TaskIR
before any executor dispatch or service connection. Service replies must match
the submitted `task_id`, `task_digest`, `operator_id`, and `program_id`.
An outer Orchestra `executed` envelope cannot override a nested Agent's blocked
or pending TaskIR receipt. Missing results, unknown states, contradictory
readiness, or mismatched identity fail closed without echoing rejected values.
Executed readiness cannot simultaneously declare a blocking stage, blocking
reason, or required repair action.

Only `HeadlessExecutorOutcome.status == "executed"` publishes bindings and
increments `executed_step_count`. `blocked`, `failed`, `cancelled`, and unknown
executor statuses halt the batch before later side effects. A blocked receipt
retains its readiness and recovery action; it is not a confirmation receipt
unless `blocked_by_confirmation` explicitly identifies a confirmation gate.
The mock TaskIR execute path remains a blocked preview, not a solver result.
Explicit CLI execution returns a nonzero exit code for blocked runs, after
writing the requested run report; JSON stderr identifies
`headless_execution_blocked` with `retryable: false`. Dry-run remains a separate
planning mode. These are native batch/CLI guarantees, not a claim that all
three standalone SDK clients or installed deployments have been qualified.

#### Contract-owned risk and confirmation

In native execution batches, `steps[].risk` is a contract-derived label, not a
caller-editable permission override. `validate_batch` rejects any label that
differs from the registered action contract, including stricter labels and
swapping `sensitive` with `destructive`. Normalizing a workflow document derives
the label automatically. Regenerate or repair imported batches against current
contracts rather than suppressing validation or trusting an old plan.

Validation covers the whole batch before any source computation, HTTP write or
preview. A mismatch yields an `invalid` run with zero executed steps, no step
receipts, and `kyuubiki.headless.document_validation` at `batch_validation`.
Neither `--allow-sensitive` nor `--allow-destructive` authorizes malformed
metadata. An invalid execution plan still displays the registered contract's
risk and confirmation flag, consistently with its policy summary; it remains
non-executable until its validation issues are repaired.

For valid batches the two flags are independent: sensitive authorization does
not allow `project_delete`, and destructive authorization does not allow a
sensitive workflow submission or browser snapshot. A blocked confirmation is
not a contract failure and does not automatically resume or retry. Callers may
add stricter application-level approval policies around the SDK without
rewriting the batch's contract label. This is the native batch executor's
confirmation boundary, not a replacement for service authentication or a gate
on direct low-level `execute_step` calls.

See [native risk-gate regression](../reports/headless-contract-risk-20261007.md)
for imported-batch rejection through SDK and CLI, no earlier computation or
write, and deletion of only a test-owned temporary project after explicit
destructive approval.

#### Job result availability gate

Native `job_wait` validates the returned job identity and public status before
polling again or accepting completion. Missing, foreign or contradictory
identity/status fields stop with `kyuubiki.headless.job_receipt_invalid` at
`job_observation`. The accepted states follow `schemas/job.schema.json`;
`running` is not a substitute for its `solving` state. This validates the
observation boundary, not every field in the complete job schema.

Native `result_fetch` requires a matching job with `status: "completed"` and an
explicit object result. Queued, active, failed and cancelled jobs may retain
runtime objects in storage, but those objects cannot authorize bindings or
downstream writes. Null, scalar, array and missing result values are not success.
Unavailable results stop with `kyuubiki.headless.job_result_unavailable` at
`result_fetch`; both gate failures are non-retryable with no replay strategy.
Inspect `job_fetch`, explicitly wait on the same ID when it is still active,
and run only the intended continuation after a valid completed result exists.

The default read checks `/api/v1/jobs/:job_id` before using its inline result.
If that completed response omits the result, the fallback result endpoint must
also match the requested ID and contain an explicit object. Setting
`prefer_job_result: false` checks the metadata-only `/status` route before
reading `/api/v1/results/:job_id`; it does not bypass completion or download a
large result twice. These are separate reads, not an atomic database snapshot.
Empty objects and opaque artifact-reference objects pass this availability
gate; model semantics, scientific validity and artifact integrity need their
own checks. Native SDK/CLI enforcement does not imply standalone SDK parity.

See [native job-result gate regression](../reports/headless-job-result-gates-20261007.md)
for retained-result rejection through actual storage, HTTP, SDK and CLI,
and a real bar solve followed by result reuse without resubmission.

#### Uncertain write acknowledgements

Native service writes distinguish a failure before connection from a failure
after a request write has been attempted. For methods other than `GET`, `HEAD`
and `OPTIONS`, write/read failure, invalid HTTP framing, truncated declared
content, malformed JSON or an empty success body means the operation may have
taken effect. A fully received HTTP 5xx error also does not prove nonexecution.
These failures report `kyuubiki.headless.service_request_outcome_unknown` at
`transport`, with `retryable: false` and `retry_strategy: "none"`. Streamed
artifact uploads and deadline-bound requests use the same boundary.

The batch stops without publishing this step's bindings or dispatching later
actions. Zero executed steps means zero validated execution acknowledgements,
not zero server-side effects. Do not resend the step or replay the whole batch
automatically. Inspect the relevant project/job records and owning service,
reconcile the outcome, then explicitly authorize only the intended continuation.
TaskIR execution keeps its specialized `operator_task_outcome_unknown` category
and original-attempt inspection rules. Unknown job-submission IDs are not
automatically recovered by this transport gate.

Connection failure before writing retains its existing transport diagnostic;
read-only requests do not acquire the write-outcome marker. A complete HTTP 4xx
rejection retains its original classification and details. An empty HTTP 204
is accepted as an explicit no-content acknowledgement; an empty HTTP 200 is
not a JSON acknowledgement. This method-level policy conservatively includes
query-shaped POST routes. It is not an idempotency, durable delivery or complete
HTTP parser guarantee, and a parsed JSON object still needs action-specific
semantic checks.

The public `headless-failure-receipt` v1 schema now declares the native unknown
outcome, job receipt, unavailable result and binding categories, and forbids
retry permission for them. Step zero is reserved for `run_preflight` contract
failures; execution step receipts use positive indices. The native contract
regressions check emitted categories/stages and these schema policy facets,
not arbitrary JSON Schema compliance or cross-language implementation parity.

See [native write-acknowledgement regression](../reports/headless-write-acknowledgements-20261007.md)
for actual project commits and accepted bar calculations whose real responses
are consumed by a test relay and withheld from SDK/CLI callers.

#### Submission acknowledgement gate

Native asynchronous submissions require an explicit `job` object, an unmodified
usable `job.job_id`, and a public job status. IDs must already satisfy the
service path-segment policy; the SDK does not trim or repair an invalid ID.
Optional top-level `job_id` and `status` must match their nested counterparts.
This shared gate covers every registered direct FEM submission, composite panel
submission, catalog/graph workflows, direct mesh routes and model-version solves.

A complete 2xx reply containing `{}`, a missing/unsafe ID, an unsupported status,
or contradictory repeated fields does not acknowledge the submitted job. It
reports `kyuubiki.headless.service_request_outcome_unknown`, retaining a
`job_receipt_invalid` detail, with no retry permission or replay strategy.
The batch publishes no bindings from that step and stops before later writes.
Model-version solve-and-wait also stops before polling or result reads.
The server may already have accepted and calculated the job: this is not
evidence of nonexecution, and an unknown ID is not automatically recovered.

Valid active-state receipts acknowledge submission, not completed computation.
A valid `completed` submission receipt also does not certify a numerical result;
the existing result-fetch gate remains separate. Explicit `failed` or `cancelled`
receipts stop as known terminal failure rather than unknown acknowledgement.
Their explicit terminal markers take precedence over keywords in the reason:
connection, queue, timeout or authorization text cannot grant retry permission
to an already failed or cancelled job, including during `job_wait`.
Identity consistency does not prove which request produced a server-assigned ID,
and this gate does not add submission idempotency or an exactly-once guarantee.

See [native submission receipt regression](../reports/headless-submission-receipts-20261007.md)
for the malformed-reply matrix and a real accepted bar-job chain whose reply
loses only its ID through an explicitly test-only fault relay.

#### Submission association gate

Native FEM, composite panel and explicit mesh submissions compare the job's
`project_id` and `model_version_id` against the canonical fields actually sent.
Explicit IDs must be usable strings. Native FEM also preserves inline model
context when moving large input into an artifact reference; explicit outer
context takes precedence. Only these two small fields are retained for checking,
not another copy of the mesh. Saved model/version routes use the verified parent
context from their library read. Optional repeated top-level association fields
must agree with the nested job, even without request constraints.

Missing, malformed or different requested association in a complete 2xx reply
is `service_request_outcome_unknown` with `job_receipt_invalid:` detail. It stops
before bindings, polling, result fetching or later writes, without automatic
retry. Check association before interpreting a failed/cancelled status: a
terminal receipt for the wrong context is not an acknowledged failure of the
requested work. Matching terminal receipts keep their known failure category.

Orchestra rejects a contradictory project/checkpoint pair before dispatch (HTTP 422,
`:model_version_project_mismatch`). A version alone still selects its owning project.
For version-bound native FEM jobs, a different solver, effective input or model
artifact returns HTTP 422 (`:model_version_input_mismatch`) before job creation.
Save the edit as a new version or reload the selected checkpoint, including when
replaying an older version. Do not silently drop the version ID or retry unchanged.
This is admission-time consistency, not authorization or immutable history.

Unspecified fields are not inferred as caller constraints. Native catalog/graph
SDK submissions currently send only their workflow graph/ID and input artifacts;
this change does not silently forward or promise their unused context options.
The explicit mesh branch is fixture-tested, not deployed Orchestra endpoint
qualification. Association is not an immutable input digest, result provenance,
full schema or exactly-once guarantee. See the
[submission association regression](../reports/headless-submission-context-20261007.md).

#### Library acknowledgement gate

Native `project_create`, `project_update`, `project_delete`, `model_create` and
`model_version_create` require explicit record objects with usable unmodified
identifiers. Repeated top-level identities must agree. Update/delete receipts
must identify the requested project; model/version receipts must identify the
requested parent. Model creation also requires a usable `latest_version_id`.
Version creation requires a usable project ID and consistent optional
`model_version_id` aliases before publishing that normalized binding.

Malformed 2xx receipts retain a `library_receipt_invalid` detail under
`kyuubiki.headless.service_request_outcome_unknown`, with no automatic retry,
success count, bindings or later writes. A library delete follows the existing
HTTP 200 `{project: ...}` contract; an empty 204 cannot supply its required
project receipt. Complete 4xx diagnostics and transport-only no-content
acknowledgements remain unchanged. The write may already have taken effect.

Native direct FEM requests preserve explicit project/version context, including
artifact-backed models. Saved-version solves through registered native FEM
routes now send the canonical version reference to Orchestra, rather than only
adding a local output label. Orchestra derives the persisted project/version
association. This does not certify model payload identity, general mesh routes,
full schema compliance, durability or scientific correctness.

See [library receipt and version-association regression](../reports/headless-library-receipts-20261007.md)
for actual database writes with test-corrupted replies and a seven-step
project/model/version/solve/result/cleanup chain using actual Rust Agents.

#### Saved model reference gate

Native `solve_from_model_version`, `solve_and_wait_from_model_version` and
reference-based `direct_mesh_solve` validate the selected GET record before
submitting work. Its unmodified canonical ID must match the requested object;
project/model parent IDs must be usable, repeated IDs must agree, and caller
parent hints must match. Kind must be a usable string and payload an object.
Version aliases cannot contradict `version_id`. Batch documents still use
their registered canonical required keys. Native saved-version solves require only `model_version_id`; Orchestra-routed studies do not require `endpoints`, while an unsupported direct-mesh fallback still does. Executor aliases are not an extension
of batch preflight contracts.

A saved reference cannot be combined with `input` or `model_payload`, even a
null field. Choose a saved source or explicit input, rather than relying on
implicit source precedence. Invalid reads stop with `model_reference_invalid`
under `contract_failure` at `validation`, with no automatic retry, successful
step, published binding or subsequent computation request. Unlike an invalid
write acknowledgement, this gate is before compute submission, not an uncertain
write. Read transport and complete 4xx diagnostics keep their existing policy.

The native FEM fallback now carries verified project/version context from
`direct_mesh_solve`. A mutable model reference carries its project but is not
silently labeled with its latest saved version. The already-resolved version
fallback does not read the record again or mix it with caller inline data.
Existing explicit study-kind and material overrides remain supported; this is
not kind/payload equivalence, a full schema gate, immutability proof, authorization
or scientific qualification. Explicit mesh routing is fixture-checked separately
from the actual Orchestra native fallback.

See [saved reference regression](../reports/headless-model-reference-gates-20261007.md)
for bounded invalid-reply cases, actual no-calculation observations and normal
model/version chains with independent small-bar displacement checks.

#### Job/result read association gate

Native `job_fetch`, `job_wait` and `result_fetch` require an unmodified safe `job_id`.
Executor aliases must agree; blank, padded, non-string or conflicting IDs stop
before I/O instead of selecting or trimming one. Batch documents still use
their registered canonical required keys.

Optional `project_id`, `model_version_id` and `simulation_case_id` constrain
the returned job association. Their camel-case executor aliases must agree.
A supplied ID must be a safe string; explicit `model_version_id: null` requires
a declared null version association, not a missing field. A missing hint imposes
no caller-specific association requirement. Every polling reply checks the
supplied constraints. Repeated top-level context must agree with the job.

For separate result reads, optional repeated context and an optional nested job
must agree with the already-verified job metadata. The normal result endpoint
returns no job metadata: its job identity and explicit object-result gate remain
essential, but are not an independent proof of payload provenance.

`prefer_job_result` / `preferJobResult` must be boolean and agree if both are
present; the default remains true. This option is checked before reads and
before a combined saved-version solve submits work. Combined version solve/wait
keeps the selected version and any explicit project hint through both waiting
and result reading. It does not depend solely on the local output version label.

Invalid read options or association checks stop as `job_read_invalid` under
`contract_failure` at `validation`, with no retry, successful read binding or
later steps. A preceding solve may already have completed or remain active;
failed reads and zero successful combined steps do not prove nonexecution.
Reconcile the job and explicitly continue reading, not automatically resubmit
the computation or replay the whole batch. No result metadata is fabricated,
and this is not authorization, full schema or scientific validation.

See [read association regression](../reports/headless-job-read-gates-20261007.md)
for option boundaries, cross-response disagreement, explicit polling constraints,
actual corrupted version associations and successful rereads without calculation.

#### Single job observation gate

Native `job_fetch` now applies the same exact request/alias and optional
project/version/case constraints as other job reads. The GET detail response
must contain an explicit `job` matching the requested identity, a public status,
and consistent repeated identity/status/context fields. Invalid identity/state
receipts fail with `job_receipt_invalid` at `job_observation`; option or
association faults use `job_read_invalid` under `contract_failure` at
`validation`. Both stop before successful bindings or later steps, with no
automatic retry. Transport failures and complete HTTP rejections retain their
read-only policies rather than becoming uncertain writes.

This action observes a job; it does not wait for or certify computation.
Queued/active/failed/cancelled jobs remain inspectable, including their reason
and retained diagnostic data. An `executed` query outcome and a zero CLI exit
mean the query succeeded, not that its job completed successfully. The detail
endpoint and existing raw/result fields are retained. The binding resolver does
not enforce a scientific admission boundary on arbitrary diagnostic values;
use `result_fetch` for completed-result admission, not a diagnostic result field
as a substitute. Result admission itself is still not scientific qualification.

See [single job observation regression](../reports/headless-job-fetch-gates-20261007.md)
for malformed-reply coverage, actual SDK/CLI fault injection, successful
diagnostic reads and the independent small-bar oracle. No complete Job schema,
authorization, immutable provenance or installed-platform claim is added.

#### Native HTTP response budgets

Ordinary native Rust service requests and streamed model uploads now share the
bounded reader used by deadline requests. The client never reserves response
storage from an untrusted `Content-Length`; an over-budget declaration fails
as soon as the headers arrive, while unframed/chunked bytes are counted as read.
Headers are separately limited to 64 KiB, including the terminating delimiter.
The total wire limits include headers and chunk framing:

| Response route | Maximum wire bytes | Default total network time |
| --- | --- | --- |
| Ordinary service routes | 64 MiB | 30 seconds |
| TaskIR execution | 64 MiB | Explicit `OperatorTaskRequestBudget` |
| Job status and model artifact upload receipt | 8,000,000 | 30 seconds for status; 600 seconds for upload |
| Single job detail, result, saved model or saved model version | 512 MiB | 600 seconds |
| Original dispatch-result receipt | 10 MiB | Existing explicit inspection budget |

These are fixed, read-only native transport policies, not solver parameters.
TaskIR execution retains its explicit `OperatorTaskRequestBudget`, rather than
the ordinary 30-second default. Job waiting and original-attempt inspection
retain their own caller deadlines. Explicit deadlines take precedence. Ordinary
JSON I/O retains a 30-second inactivity ceiling within its total budget. Artifact
upload has one 600-second network budget across DNS, connection, streamed writes
and acknowledgement reading; local file creation/reads and JSON parsing are not
preemptible operations under that network deadline. No received bytes renew it.
The large response cap is independent of `KYUUBIKI_MODEL_ARTIFACT_MAX_BYTES`;
raising the upload limit does not silently raise the client response limit.

Read resource failures stop as `kyuubiki.headless.service_response_limit_exceeded`
at `transport`, with `retryable: false` and no replay strategy. Oversized writes
remain `service_request_outcome_unknown`; TaskIR keeps its specialized unknown
outcome classification. Rejection stops successful bindings and later actions,
but does not undo a committed write or completed computation. Known HTTP
rejections retain their existing policy when the complete reply fits the budget.
Non-chunked JSON decoding borrows the existing body instead of copying the whole
string again. Chunked bodies still require decoding into owned storage.

These limits bound a single wire buffer, not total process RSS or concurrent
requests. Parsed values, live bound outputs, retained `job_fetch` raw/result
mirrors and large error diagnostics can still consume additional memory. Reads
still require connection close; a peer holding a complete reply open is bounded
by the deadline, not treated as a successfully framed response early. These are
native source guarantees, not installed, cross-language, 1M-scale or scientific
qualification. See [response-budget regression](../reports/headless-response-budgets-20261007.md).

#### Runtime binding gate

For native batches, `{{steps.N.result.output}}` is a whole-value reference to a
declared top-level output, not string interpolation or a nested JSON path.
Preflight checks the action contract; execution also requires that output to
exist in the actual completed source result. Missing fields or non-object source
results stop the dependent step before an executor or HTTP call. Required keys
are checked again after binding: null, empty and whitespace-only required values
cannot authorize the next step. Optional null values remain valid at this gate;
action-specific type and model validation still apply separately.

The run summary reports `kyuubiki.headless.binding_resolution` at
`payload_resolution`, with `retryable: false` and no retry strategy. Completed
source steps stay completed. Repair the dependent payload and author an explicit
continuation containing only the intended remaining actions; do not replay the
whole original batch automatically. Full in-memory results are bound before
report compaction. `result_preview` is not a full-result checkpoint. Separately
fetched original receipts still need their task/attempt/completion gates and
explicit caller authorization before downstream use.

Dry-run uses the same binding gate and stops at the first confirmation gate
instead of previewing dependent actions with an unapproved source. Missing
preview outputs stop the dry chain; that is not evidence of real solver failure
or permission to substitute synthetic computation results. Registered
asynchronous `solve`/`material_solve` previews supply a deterministic `job_id`
with `preview_only: true`, but no numerical `result`. This keeps explicit mock
material-template chains bindable without weakening research posture, which
still rejects mock execution. References are
expanded once; inline template fragments and strings inside bound results are
not recursively evaluated. Payloads with no references remain borrowed rather
than being cloned merely because a previous step completed.

See [native binding regression](../reports/headless-runtime-bindings-20261007.md)
for real read-route and TaskIR chains, CLI failure reporting, and explicit
downstream continuation without repeating the completed computation.

#### Native binding result lifetimes

After validating a native execution batch, the client counts whole-value
references in its original step payloads. The private binding cache retains
only the top-level outputs actually referenced by later steps, not every
completed result or its unused `raw` mirrors. Each output has its own lifetime:
earlier uses receive independent values; the final use takes ownership of the
original value and removes it from the cache. Unreferenced and terminal results
are not retained there. No extra service read, write or computation is added.

The public result and run-report shapes, binding syntax, confirmation ordering,
missing-output errors and no-replay policy are unchanged. Full results are bound
before report compaction. Dry-run/local preparation still retain their existing
report previews, copying only referenced fields into the binding cache. Bound
result data stays opaque; embedded template-looking strings do not extend the
reference plan or get evaluated again.

This reduces completed-result retention and final-use copies, not total process
RSS. Multiple live branches, overlapping requested fields, public `job_fetch`
raw/result normalization, serialization, report construction and parsed values
still have their own allocations. The cache is not durable storage, a resumable
checkpoint or permission to replay work. No 1M-scale, installed or cross-language
qualification follows from the native ownership tests. See
[binding lifetime regression](../reports/headless-binding-lifetimes-20261007.md)
for the 20-layer ownership test, old-resolver comparison and real result-to-version
SDK/CLI chain without repeated computation.

#### Native result envelope ownership

Native service result normalization now assembles owned JSON values directly,
instead of deep-copying them again through `json!`. Job observations/submission
receipts move their original envelope into `raw`; each separately exposed field
is copied once where the public shape requires an independent value. The public
`job_fetch` `raw`/`result` mirrors are still present and independently mutable.

Preferred `result_fetch` moves the validated original result and job object into
its existing output. The separate result route also moves its result value.
`solve_and_wait_from_model_version` moves its completed `solve`, `wait` and
`result` envelopes into the same existing nested structure. Metadata aliases,
optional null/default values and diagnostic fields are unchanged. Receipt,
association and successful-completion gates still run before normalization;
neither fewer allocations nor query success relaxes result admission or replay.

Pointer tests verify array/string ownership and old-shape comparisons verify
value compatibility. Real SDK/CLI chains preserve complete stored results and
perform only the explicitly requested computations. This removes unnecessary
normalization copies, not required public mirrors, JSON parsing/serialization
allocations, concurrent-request memory or process-wide RSS. It adds no streaming,
durable checkpoint or 1M-scale qualification. See
[result ownership regression](../reports/headless-result-ownership-20261007.md).

#### Native HTTP request buffer bounds

Native JSON requests serialize into one encoded byte buffer with the existing
8,000,000-byte inline limit. The boundary remains inclusive and Content-Length
counts UTF-8/escaped JSON bytes, not characters. Once encoding exceeds the limit,
the partial buffer is released; remaining encoding is counted without retention
so the existing exact `size_bytes` diagnostic and artifact/reference advice stay
available. Size, path and token validation still complete before connection.
Fallible buffer reservation and checked counting fail before submission.

The request head holds only headers, not another body copy. Borrowed header/body
slices are sent with vectored writes; partial writes advance those slices under
the same nonrenewable deadline. The encoded body is released before receiving
the response. Absent/null bodies, header order, escaping, response budgets,
receipt/completion gates and unknown-write/no-replay rules are unchanged. Large
direct FEM artifacts keep their existing streamed file transport.

Byte/capacity tests and an exact-limit Unicode socket transfer verify the native
transport. Real SDK/CLI result-to-version chains also preserve full multilingual,
escaped research notes and complete calculation results without extra computation.
These checks do not qualify installed or independent cross-language clients.

This limits the encoded request buffer, not total RSS, caller payloads, field
selection copies, kernel buffers, parser results, reports or concurrent requests.
Oversized encoding still runs to completion to measure its exact size; network
deadlines do not preempt that CPU work. No throughput/RSS number or 1M-scale claim
follows. See [request buffer regression](../reports/headless-request-buffers-20261007.md).

#### Native report compaction ownership

Native report compaction shares one policy for borrowed and owned values. Arrays
with at most 128 items remain arrays; larger arrays retain three recursively
compacted samples plus counts. Strings with at most 4096 UTF-8 bytes remain
strings; longer strings retain their byte count and first 256 characters. Public
markers, values, ordering and thresholds are unchanged.

Borrowed batch inputs remain untouched. Resolved owned payloads and unreferenced
result fields transfer their eligible array buffers, object keys and short strings
into the report instead of copying them. Oversized arrays use a fresh three-item
sample buffer rather than retaining their original vector capacity. Overreserved
small arrays/strings release excess capacity instead of carrying it into reports.

Completed result fields needed by later bindings retain their full original
values in the private cache; only their independent report preview is copied.
Unused fields move into the report, and final binding use still transfers the
original value to the dependent action. Noncompleted outcomes do not populate
the cache or enable later actions. Dry-run/preparation previews, confirmation,
failure classification, no-replay rules and report schemas stay unchanged.

The earlier borrowed compactor already skipped large array/string tails; this
does not claim removal of a previous full copy of those tails. Pointer/capacity
and previous-policy comparisons verify ownership and shape. Real SDK/CLI chains
check summary samples and Unicode prefixes against full stored data without
extra computation. Reports, shared previews, caller payloads, parser results,
keys and concurrent branches still allocate; there is no aggregate report/RSS
cap, throughput benchmark, installed or scale qualification. See
[report compaction regression](../reports/headless-report-compaction-20261007.md).

#### Native CLI output publication

The native `headless` example CLI streams pretty JSON through a 64 KiB writer
buffer instead of allocating another complete encoded document. This covers
`init`, `render`, `plan`, run/preflight reports, material reports, parameter-patch
receipts and research-round evidence. JSON values and formatting remain unchanged;
only stdout adds its existing trailing newline. Independent SDK consumers still
choose their own serialization and storage; other example CLIs are outside this
scoped writer change.

File output uses an exclusively created same-directory temporary file, flushes
and syncs it, closes it, then renames it over the destination. No delete-first or
old-report backup is used. Before publication, encoding/write/validation errors
leave a previous committed file untouched; ordinary failure cleanup removes the
owned temporary file on a best-effort basis. Unix output has owner-only `0600`
mode. Symlink, special-file, directory and read-only destinations are rejected;
choose a regular writable file in a trusted output directory instead.

If run, material or round-evidence publication fails after computation, JSON
stdout retains the run receipt without relabeling successful calculation as
failed. An output failure cannot grant replay permission. A real Orchestra/Agent
regression completes one 513-node bar calculation, rejects report publication,
then uses explicit `job_fetch`/`result_fetch` reads to publish a recovery report;
the calculation count remains one. Preflight output failure similarly retains
the original invalid-document receipt when stdout remains available.

This is single-file publication, not a multi-artifact transaction, restart
checkpoint, power-loss guarantee or hostile-directory sandbox. A killed process
can leave a temporary file; cleanup errors and directory changes are not globally
reconciled. Broken stdout returns a structured error where stderr is available,
but stdout cannot be atomic or guaranteed complete. The 64 KiB encoding buffer
is not a total report/RSS cap, and syncing adds I/O rather than proving throughput
improvement. See [output publication regression](../reports/headless-output-publication-20261007.md).

#### Native CLI artifact path protection

The native example CLI reserves artifact paths before reading/applying a patch
or executing a batch. `run` protects the source workflow, `--parameter-patch`,
`--research-round-spec` and `--previous-round-evidence` against every declared
`--report-out`, `--material-report-out`, `--research-round-out` and
`--parameter-patch-receipt-out`. The four outputs must be distinct, and one
output file cannot also serve as another output's parent directory. Declared
outputs are reserved even when a later validation would make them inactive.

`render` and `plan` protect workflow/patch inputs against `--out` and the patch
receipt, including collisions between those two outputs. `inspect` and
`validate` protect their inputs against the patch receipt. Without `--out`,
transforms can still emit JSON on stdout. Distinct existing regular report files
can still be explicitly replaced. `init` has no consuming inputs and retains
its existing explicit output behavior; this guard is not an in-place edit mode.

Relative/absolute spelling, dot segments and existing parent symlinks are
resolved without creating directories. Existing Unix hard-link aliases use
device/inode identity. macOS/Windows conservatively reserve ASCII case-only
variants, including output ancestors, even on case-sensitive volumes. This
does not establish prospective Unicode normalization, Windows hard-link identity
or special/network filesystem equivalence. Unresolvable paths fail closed.

Initial rejection returns `output_path_conflict`, stage `command_validation`,
with `retryable: false`. JSON `run` stdout contains an invalid zero-step receipt;
no file output is written, including an otherwise distinct failure-report path.
The workflow identity is `unresolved` because rejection precedes document decode.
An actual Orchestra/SQLite/two-Agent regression checks unchanged project/job
records, unchanged source bytes and zero Agent calculations after rejection.

The complete path set is rechecked before staging and immediately before each
file replacement. A newly observed alias stops publication and cleans owned
staging on ordinary failure. If calculation already completed, retain its stdout
receipt and inspect the original job/result; never automatically replay the
batch. These checks prevent common path mistakes, not hostile-directory races,
power-loss, input-content immutability or a multi-file transaction. Independent
SDK consumers retain their own storage policy. See
[artifact path regression](../reports/headless-output-paths-20261007.md).

#### Built-in material plan preflight

Call `validate_material_report_compatibility(study, &effective_batch)` before
executing a built-in material study. The native CLI does this before constructing
its service executor. Template identity alone is insufficient: each of the five
current study builders interprets three results against its fixed candidate list.

Preflight requires the matching solver action for every unique declared candidate,
the matching research study, and exactly one ordered `result_fetch` per candidate.
Every readback must reference an earlier owned solve or wait's `job_id`, with a
preceding `job_wait` for that same source. Missing/extra candidate solves or reads, repeated
candidate sources, swapped readbacks, literal unrelated jobs and contradictory
job aliases fail closed. Ordinary batch validation still checks indices, actions,
risk and bindings. Dielectric plans additionally require non-empty element lists
and positive represented SI permittivity consistent with the relative value.

##### Fixed material report inputs

The same API now compares solver models, constitutive constants, geometry,
boundary conditions and composite feedback/loss inputs with the selected
candidate's built-in profile. Fixed research properties and material-card labels
must also agree; unknown model/coupling/property fields are rejected rather than
silently ignored. Profiles are generated once per used study from the existing
workflow factories and retained as a finite 15-candidate reference set. Caller
models/results are never cached or copied by this comparison. Numeric comparison
permits only floating-point JSON roundoff (8 machine epsilons relative to magnitude,
with no absolute floor), not a physical tolerance or relaxed solver admission.

Root-level project/version/case context, `notes` and `annotations` remain allowed;
ordinary runtime association checks still apply. Research display labels, notes,
objectives and annotations may differ, and study aliases still resolve normally.
These annotations do not redefine the candidate's canonical report identity.
Changes to conductivity, density, strength, thickness or coupling cannot be
reported using the original fixed candidate constants, even when SI values agree.
Use generic Headless execution plus a custom research specification, or supported
materialized-candidate builders with their matching report. This gate applies only
when opting into the fixed built-in report, not general solve/patch execution.
See [input profile regression](../reports/headless-material-input-profiles-20261007.md).

Canonical interleaved chains and grouped solve -> wait -> ordered-read chains
both pass; fetches may bind through a preceding owned wait. Study aliases remain
supported. Batch payloads still require canonical `job_id`; the native executor's
`jobId` alias does not replace that requirement, and both aliases must agree if
present. SDK preflight borrows the batch without mutation or execution.

Non-empty invalid plans return `material_report_input_contract_mismatch` at
`material_report_validation`, with a non-retryable invalid zero-step run receipt.
An empty workflow document is rejected earlier by document normalization at
`command_validation`; a directly constructed empty batch fails this material
preflight. Explicitly requested failure run files may be written, but prior
material outputs and source bytes remain unchanged. These static rejections issue
no workflow service requests, including writes before the first candidate solve.

This optional fixed-study policy does not constrain arbitrary Headless workflows
or independently supplied result payloads passed to `build_material_report`.
Retained results require their own identity, completeness and scientific checks;
post-run builders still reject incomplete result sets. Declared candidate labels
are not authenticated provenance or independent physical validation, even when
inputs match the built-in screening profile.
Runtime result, numerical and lineage validation remain separate gates. Mock
preview success is not material research qualification. See
[material preflight regression](../reports/headless-material-preflight-20261007.md).

#### Research input identity

Native research run reports also bind their effective inputs before dispatch.
Evidence builders reject missing, unsupported or stale input fingerprints,
including tiny changes hidden by legacy lineage digest rounding. Older reports
remain readable, but cannot be backfilled into new qualified evidence. See
[Headless research input identity](./headless-research-input-identity.md).

#### Verified material research bundle import

For a saved `kyuubiki.material-research-bundle/v1` JSON document, use
`MaterialResearchBundle::from_json_verified(&text)` in either Rust SDK. It checks
structure and all four embedded artifact SHA-256 digests using compact original
JSON tokens plus LF. Formatting whitespace may change, but object order, number
tokens and string escapes must not. Read the original file, not reserialized JSON.
The in-memory `validate_material_research_bundle` helper checks structure only.
Digests cover the four artifacts, not all bundle metadata; they detect content
drift, not producer authenticity or physical correctness. Python/Elixir helpers
remain structure checks. See [the import regression](../reports/material-research-bundle-import-20261008.md).

#### Retained material run results

`build_material_report_from_run` and `build_material_report_from_input` check
retained execution records before interpreting results against fixed candidates.
The latter also accepts caller-owned raw arrays or `results`/`result_payloads`
objects and an optional optimization profile; the standalone native material
report command now uses this same input dispatcher.

A run must declare the current schema, a named `execute:` mode, `status: ok`,
valid issue-free validation, no confirmation/failure stop, a matching successful
step count, ordered indices and only `executed` steps. Each result fetch requires
a resolved job identity, consistent aliases, a matching receipt and an explicit
object result. Failed/unfinished runs cannot contribute partial results; dry runs,
unknown step statuses, missing results and compacted root summaries fail closed.
Non-mock runs reject explicit preview receipts. An explicitly declared mock run
remains a preview, not a scientific result.

Fixed reports additionally require every unique candidate's matching study and
solver, a unique submitted job, a completed owned wait and canonical result order.
Explicit returned root research identities must not contradict that candidate job.
Interleaved/grouped schedules, study aliases and custom workflow IDs remain valid.
Run-shaped JSON cannot bypass these checks by adding a fallback `results` array.
Validation borrows retained payloads; only admitted result objects are cloned for
the existing owned report API. It performs no service requests, replay or writes.
This proves declared receipt consistency, not authenticity, physical input
immutability, numerical accuracy or durable recovery. Raw arrays retain caller
responsibility for identity and applicability. See
[retained-run regression](../reports/headless-material-run-results-20261008.md).

#### Post-run artifact generation

The native CLI routes material-report construction and research-evidence
construction through its post-run artifact boundary. A generation error retains
the completed report on JSON stdout or the ordinary text report, including job
identities and successful-step counts. An already published run file remains
available. The CLI exits nonzero with `report_generation_failure` and does not
relabel computation as failed or fabricate research evidence. Execution and
preflight failures keep their existing categories; publication and path errors
also retain their own diagnostics. Metric/path text cannot turn a generation
failure into a retryable job timeout.

Repair extraction or metric/lineage mapping only against retained results.
Do not change physical inputs and claim an old result belongs to them. If required
results are missing or invalid, the study remains incomplete; additional
computation requires an explicitly authorized new plan, not automatic batch replay.
Independent SDK callers can use `build_headless_research_round_evidence` and
`verify_headless_research_round_evidence` on the effective batch, retained run,
corrected spec, and applicable patch/previous evidence without executing a task.
This is explicit derived-artifact regeneration, not a new CLI retry/resume command.

For a plain `result_fetch` step, a retained scalar can occur at
`/steps/0/result_preview/result/tip_displacement`. A combined
`solve_and_wait_from_model_version` step wraps the fetched result and uses
`/steps/0/result_preview/result/result/tip_displacement`. Inspect the actual
envelope and choose the zero-based step index rather than guessing or weakening
the numeric/lineage checks. The real Orchestra/two-Agent regression repairs this
mapping, rebuilds and verifies evidence through the public SDK, checks the bar
displacement independently against `FL/EA`, and retains one job/calculation.

Failed construction does not replace a prior material/evidence file. That file
may belong to an older run: its presence is not completion proof. Validate its
batch/report hash and lineage before use. Already published artifacts are not
rolled back when a later phase fails. No multi-artifact transaction, durable
restart, hostile-directory, deployed or scientific/scale qualification is added;
stdout can still fail. Independent SDK consumers choose their own error/storage
policy. See [artifact generation regression](../reports/headless-artifact-generation-20261007.md).

Local verification is retained in
[native-headless-task-completion-20261005.md](../reports/native-headless-task-completion-20261005.md):
malformed/stale receipt rejection, side-effect isolation, full-result binding
preservation, and a real development-Agent TCP sequence with an independent
axial-bar displacement check. The test-only HTTP envelope adapter does not
replace an actual Orchestra deployment or qualify unresolved modal materials.

The same preview payload now includes a
`kyuubiki.headless-operator-task-failure/v1` `failure_receipt` with the failed
stage, task identity when available, and a recovery action. This mirrors the
agent-side `operator_task_failure_receipt` shape while staying local to SDK
dry-runs.
Python and Elixir SDK helpers can recursively extract both receipt shapes from
control-plane, batch, or agent RPC payloads, so automation can route recovery
without knowing where the service embedded the failure envelope.
Control-plane batch preparation/execution failures use
`kyuubiki.control-plane-operator-task-failure/v1` and are surfaced both on the
failed case entry and in the batch-level `failure_receipts` list.
Batch checkpoints retain those receipts in their preparation/execution summary,
and resume plans expose `recovery_actions` so automation can decide whether to
retry failed cases or repair invalid TaskIR/batch entries first.

### Official Rust model task completion gate

The standalone SDK under `sdks/rust` checks synchronous task completion inside
`execute_model_headless_plan`, including custom `ModelActionDispatcher`
implementations. `operator_task_execute` binds the receipt to the submitted
task id, digest, operator, and program. Nested Agent state and present
validation/provenance mirrors are checked separately; an outer dispatch-success
wrapper is not sufficient.

`operator_task_batch_execute` additionally verifies the batch digest, execution
contract, complete counts, unique case coverage, and each case's task identity,
publication, and readiness. Partial, duplicate, stale, skipped, failed, or
contradictory receipts stop before later plan actions. Result order may differ
from request order; cases are matched by id rather than position.

The existing v2 model receipt records the attempt as `failed`, retains the
problem step's authority and unmodified output, and counts only preceding
successful actions. This means the plan did not complete, not that every
preceding calculation failed. A caller-verified receipt can enter a blocked
research frontier. `operator_task_recovery_summary` also extracts deduplicated
`required_action` values from blocked or package-resolution readiness. Repair
the named gate and explicitly invoke another approved execution; no automatic
resubmission or permission bypass occurs.

Low-level `ControlPlaneClient` methods still return raw HTTP receipts, including
blocked or partially executed batches. Their `Ok` proves transport success,
not calculation success. Preparing a task and submitting an asynchronous job
remain distinct actions and do not require a synchronous solver result. TaskIR
admission remains the runtime's responsibility; this standalone gate checks
receipts rather than duplicating the Agent engine or full TaskIR validator.
See [Rust SDK task completion verification](../reports/rust-sdk-task-completion-20261005.md)
for the bounded local Rust tests. Python/Elixir parity, installed acceptance,
authenticated deployment, and scientific qualification are separate remaining
gates.

### Orchestra task completion and batch recovery

Orchestra now validates Agent completion before publishing an executed TaskIR
envelope. Receipt task id, digest, operator, and program must match the submitted
task; present validation/provenance mirrors must agree. Pending execution or
package resolution remains `blocked`, rather than becoming completed merely
because the RPC returned successfully. Executed readiness cannot still declare
a blocking stage, reason, or required action. Only absent legacy readiness is
normalized; explicitly malformed readiness is rejected, without echoing rejected
receipt values in the error.

Tasks declaring `execution_mode: agent_native` now cross the Agent's
`run_operator_task_ir` boundary rather than being converted back to legacy solve
RPCs. An unbundled native task with `agent_fetchable: false` does not require an
attached external-package runtime. Package references and central fetch tasks
still require package readiness. `agent_fetchable` must be a JSON boolean;
strings such as `"false"` are rejected during admission, before selecting an
Agent. This routing change does not expand the Agent's advertised operator set.

An Agent RPC execution error carrying
`kyuubiki.agent-operator-task-failure/v1` is validated before Orchestra publishes
a `status: failed` execution envelope. HTTP 200 means the structured execution
receipt was delivered, not that the calculation succeeded. The failure owner,
schema, task id/digest/operator, optional program id, RPC code/message, recovery
booleans, and readiness must agree. Malformed or stale receipts return
`operator_task_execution_receipt_invalid` without reflecting rejected values.
Consumers bound identity strings to 1,024 UTF-8 bytes, stage/code/action to 128
bytes, and the failure message to 4,096 bytes. Unknown failure/recovery fields
are not forwarded by Orchestra. The message bound also keeps the native receipt
intact under run-report compaction.

Failure details remain in `failure_receipt`: branch on `reason_code`,
`failure_stage`, and `recovery.required_action`, not message text. The native Rust
run summary derives typed retryability and recommended action from that bound
receipt; its general Headless category remains `runtime_failure`, with the exact
Agent code/stage retained in the step preview. A task failure is not a transport
outage, does not penalize Agent connection health, and never automatically
fails over or replays. Existing generic RPC errors and capacity queuing retain
their prior behavior; retry advice is not replay authorization.

TaskIR cancellation before computation (`before_execution`), at cooperative
numerical safe points (`execute_solver`), or when observed at the result
publication boundary (`publish_result`) retains the submitted task id, digest,
and operator in the same failure contract. Cancellation is a failed execution,
not a successful calculation. Its action is
`inspect_cancellation_before_explicit_rerun`, with `retryable: false`; no later
native batch action is authorized. If a watchdog has already recorded a failure
for this execution generation, the RPC code/message and bound receipt retain
that terminal reason, rather than rewriting it as a later cancellation.
`watchdog_timeout` requires `inspect_watchdog_timeout_before_explicit_rerun`.

The Agent's recent-failure list is a bounded diagnostic view of 16 entries, not
the owner of an execution's terminal cause. One immutable failure record is shared
by that generation's live execution guards. Diagnostic eviction cannot replace
its request/job/method identity, original reason, generation or timing, and late
callbacks do not count or reinsert the same failed execution again. The separate
record is released with the last execution guard; it is not a disk archive or
restart-recovery ledger. Already-known failures remain readable if watchdog state
becomes unavailable, without reopening admission to new execution.

Legacy solver RPCs use that same original reason for both the outer error code
and failure details, including parameter decoding and result encoding failures.
A later decode/transport error cannot replace an already-recorded watchdog
timeout. Without a prior terminal failure, these paths still report
`invalid_params` or `result_transport_failed`, respectively. Failure replies
contain no success result or success progress; an explicit rerun has a new generation.

The final publication gate runs after the heartbeat thread has stopped, so an
in-flight heartbeat write failure cannot set cancellation after that check.
It also checks the current watchdog generation: an already-terminal execution
cannot publish success while its solver cancellation signal is still propagating.
The retained original-attempt response uses this gated reply, including a typed
`publish_result` failure instead of the computed success value. Legacy solver RPCs
likewise recheck after serialization and heartbeat shutdown, discarding success
responses and progress frames when cancellation or termination is observed.

The Agent's `solver_checkpoint` is diagnostic only (`resumable: false`), not a
numerical continuation snapshot. Orchestra forwards known failure fields, not
this separate RPC diagnostic. Local HTTP regressions cancel an owned Agent
directly, check that no downstream project or partial result is published,
and explicitly rerun the identical task on the same Agent. They cover a
precomputation axial bar, 2D modal matrix multiplication, and 3D modal final shape
validation; [native diagnostic scans](advection-diffusion-research-chain.md#cooperative-diagnosis-cancellation) also cancel without partial summaries and retain explicit-rerun attempt history. The publication boundary and already-recorded watchdog reason are
tested separately at the Rust unit boundary. Deterministic thread-shutdown tests
inject cancellation and watchdog termination only during heartbeat stop; a separate
legacy RPC regression injects cancellation during result serialization. They are
boundary fixtures, not a real-heartbeat transport fault or numerical qualification.
This does not qualify Orchestra
multi-Agent cancellation routing by itself; the separate known-dispatch
regression below covers the public asynchronous cancel path locally. Neither
qualifies authenticated deployment or cancellation after publication has begun.
There is no atomic cancel-versus-send guarantee: cancellation arriving after
the last publication check may race with response delivery.

#### Known-dispatch cancellation

`POST /api/v1/jobs/{job_id}/cancel` commits the control-plane cancellation intent
and returns a separate `cancellation` object using
`kyuubiki.orchestra-job-cancellation/v1`. It snapshots active execution leases
for that job, not the current Agent pool or a historical worker id. Queued and
reserved requests are cancelled locally; dispatched requests contact only their
captured endpoints. Active capacity is retained until the execution caller
finishes or exits. The total server-budget cleanup path captures those targets
before killing its local waiting task, so owner cleanup cannot erase the target.
Locally cancelled transport failures cannot automatically fail over; an existing
native TaskIR failure receipt is preserved instead of flattened to a generic error.

Inspect `status`, `target_count`, `registered_count`, local cancellation counts,
and per-Agent `targets`. `requested` means cancellation registration was
acknowledged, not that computation has stopped. `partially_requested` and
`delivery_failed` retain unsuccessful targets without broadcasting to idle peers.
`no_active_dispatch` means no matching live lease was found, not that no remote
execution exists. The acknowledgement sets `execution_terminal_confirmed: false`;
the persisted job's cancelled intent is distinct from a terminal native receipt.

Native `kyuubiki.agent-job-cancellation/v1` acknowledgements likewise distinguish
`cancel_registered` from `operator_package_job_release`. A bound-package cleanup
failure stays in that release field without rejecting an already registered
cancel. Unbound jobs normally return `already_released`, not a cleanup error.
The legacy `cancelled` field means registration, not proof of stopped execution.

#### Exact native execution cancellation

The separate Agent `cancel_execution` RPC selects one observed execution, not a
whole job or a future admission. Read `lifecycle.process_instance_id` and the
matching `solver_control.active` entry from `describe_agent`, then send all four
identities unchanged. The cancellation RPC's own `id` is not the target request id:

```json
{
  "rpc_version": 1,
  "id": "cancel-control-request",
  "method": "cancel_execution",
  "params": {
    "process_instance_id": "<observed Agent process instance>",
    "request_id": "<observed execution request>",
    "generation": 1,
    "job_id": "<observed job>"
  }
}
```

Use the observed generation, not a default of `1`. Missing, null, unknown or
malformed fields fail with `invalid_params`; generation must be a positive u64
integer. Identity strings must be nonblank, control-character-free and at most
256 UTF-8 bytes. The native validator does not normalize or truncate identities.
Unavailable process identity fails with `agent_lifecycle_unavailable` before any
cancellation registration. This identity fence is not authentication or authority
to contact an Agent; use the existing trusted control channel.

The acknowledgement uses `kyuubiki.agent-execution-cancellation/v1` and echoes
`execution_target`. `requested` with `cancel_registered: true` means the exact
live control was marked, not that the solver stopped or a terminal receipt was
delivered. `target_not_observed` with `cancel_registered: false` means the exact
control was not observed; it does not prove the original task never executed.
Both outcomes keep `execution_terminal_confirmed`, `pending_cancellation_created`,
`operator_package_cleanup_performed` and `automatic_replay_authorized` false.
There is no job-wide fallback, pending cancellation or package-cache cleanup.
Read the original result separately, and authorize rerun explicitly.

Local owned-Agent regressions cover a same-job sibling, an unrelated Agent with
the same request/generation, late cancellation during request-id reuse, and
process restart with generation reuse. Three real Rust SDK/Orchestra TaskIR chains
now use the public retained-dispatch path below for precomputation, 2D modal and
3D modal cancellation, then verify typed failure, downstream isolation and healthy
rerun. This does not change `POST /api/v1/jobs/{job_id}/cancel`, which remains
job-scoped. Evidence remains local, not remote or installed qualification.

#### Exact retained-dispatch cancellation

`POST /api/v1/operator-tasks/cancel-dispatch` requires write authorization and
exactly `task_id`, `task_digest`, `attempt_id` and `execution_target`. The target
contains four native identities; its job must match the retained RPC job, not
necessarily the TaskIR id, and its request must match the selected attempt.
Callers cannot supply an endpoint, infer a generation or request job-wide fallback.
The server sends one `cancel_execution` RPC only to that record's original
currently configured endpoint/session fingerprint. Missing attempts, retained
terminal observations, undispatched attempts and replaced or absent endpoints
cause no Agent RPC. The journal, job status and result publication are unchanged.

Use `inspect_operator_task_dispatch` first and explicitly choose an attempt.
A compatible active observation includes `execution_target`; null or missing
means no usable cancellation target was observed. Do not fabricate one from a
worker id or reuse it as permission to rerun. In Rust:

```rust
use kyuubiki_headless_sdk::CancelExecutionRequest;

let inspection = executor.inspect_operator_task_dispatch(task_id, task_digest)
    .map_err(|error| error.message)?;
let attempt = inspection["attempts"].as_array()
    .ok_or("missing attempts")?.iter()
    .find(|attempt| attempt["attempt_id"] == selected_attempt_id)
    .ok_or("selected attempt not observed")?;
let target: CancelExecutionRequest =
    serde_json::from_value(attempt["observation"]["execution_target"].clone())?;
let cancellation = executor.cancel_operator_task_dispatch(
    task_id, task_digest, selected_attempt_id, &target,
).map_err(|error| error.message)?;
```

Inspect the `kyuubiki.operator-task-dispatch-cancellation/v1` acknowledgement,
not HTTP success alone. `requested` means the native acknowledgement registered
that exact target; `target_not_observed` means it did not. Neither proves terminal
execution. Transport failure or an invalid Agent acknowledgement produces
`cancellation_outcome_unknown` with `cancel_registered: null`, not false. The
SDK verifies identity mirrors, all status/registration combinations and both
layers' no-terminal/no-replay authority flags. A client-side request error also
does not authorize automatic retry, fallback or replay. Fetch the original
computation receipt separately before deciding any explicit recovery.

When the cancellation acknowledgement is lost, keep the selected attempt and
observed target unchanged:

1. Treat a cancellation request error or `cancellation_outcome_unknown` as
   unconfirmed registration. Do not resend cancellation, fall back to `cancel_job`,
   select a newer generation or rerun the computation automatically.
2. Use `fetch_operator_task_result(&task, selected_attempt_id)` to read the
   original computation receipt. Match its task/digest/attempt, request,
   process instance and generation against the retained task and observed target.
   A missing, expired or inconsistent receipt remains unknown, not proof that
   computation never occurred or that cancellation succeeded.
3. A recovered typed `cancelled` failure confirms the original computation's
   reported failure, not delivery of the missing cancellation acknowledgement.
   A recovered `executed` receipt means the original computation completed; do
   not relabel it as cancelled. Neither outcome authorizes automatic downstream
   publication or a new attempt. Inspect the receipt before any explicitly
   authorized rerun.

The cancellation channel and original result channel are independent. An Agent
may register cancellation before its acknowledgement is lost, or may already
have completed before a negative acknowledgement is lost. Both cancellation
calls can look unknown to the caller. The retained computation receipt, when
available, distinguishes those cases without reexecution. Result reads do not
rewrite the dispatch journal; that journal can remain `outcome_unknown` even
after the original receipt is recovered. Agent-memory retention is bounded and
does not survive Agent restart. It is not a durable delivery acknowledgement.

Real Agent/Orchestra/Rust SDK regression tests now consume and discard the
actual native or HTTP acknowledgement, including a negative acknowledgement
after computation has completed. They verify original-receipt recovery,
unchanged journal bytes, peer/downstream isolation and an explicitly authorized
healthy rerun on macOS and a remote Linux source-test container. This is verified
source-chain evidence, not installed, authenticated-deployment or Agent-restart
qualification. See [the acknowledgement-loss report](../reports/dispatch-cancellation-ack-loss-20261007.md).

The Agent control round trip is bounded to five seconds and a 64 KiB RPC frame;
the Rust SDK shares a ten-second HTTP deadline. No target probe, job-wide cancel,
package cleanup, durable cancellation intent or journal mutation is added.
The observed process/generation is explicit caller input, not an attestation of
the original process at dispatch. Expired or stale identity is never replaced
automatically. These guarantees do not make cancellation atomic with final reply
delivery or qualify Python/Elixir SDK parity or authenticated remote deployment.

#### Legacy job-wide cancellation

The direct Agent `cancel_job` RPC preserves one-shot pre-admission cancellation:
when no matching execution control is live, it marks the next admission under
that job id for cancellation. Do not send a late job-wide cancel merely to clean
up an already-terminal original attempt; it can affect an explicit rerun using
the same job id. Inspect the original attempt's receipt separately.

A local two-real-Agent regression saturates both slots, queues an asynchronous
spring job, then cancels it only on its owner. The peer's held TaskIR remains
uncancelled; reusing the cancelled job id on that peer does not consume a stray
cancel. A following public job completes with independent displacement, force,
and strain-energy checks. Controlled tests additionally cover queue/reservation
cancellation, multiple known owners, failed acknowledgements, retained capacity,
typed failure preservation, and capture before local task shutdown. These do not
qualify durable target recovery after Orchestra restart/transport loss, remote or
authenticated deployment, every asynchronous solver, or atomic cancel-versus-send.

#### Synchronous TaskIR waiting budgets

The native Rust `ServiceHeadlessExecutor` uses an explicit bounded waiting policy
for `operator_task_execute`, separate from `job_wait` and metadata requests.
The default is 120,000 ms of Agent capacity waiting and 120,000 ms of Agent RPC
waiting, with 10,000 ms additional connection/framing allowance: a 250-second
monotonic HTTP budget. DNS, connection retries, request writes and response reads
share that deadline; incoming bytes do not renew it. HTTP has no Agent heartbeat
stream, so a silent computation is not cut off by the metadata client's 30-second
idle limit. Task response framing is capped at 64 MiB; job status polling retains
its separate 8,000,000-byte limit and existing deadlines.

Configure the native executor with a validated budget:

```rust
use kyuubiki_headless_sdk::{OperatorTaskRequestBudget, ServiceHeadlessExecutor};

let budget = OperatorTaskRequestBudget::new(120_000, 240_000)
    .map_err(|error| error.message)?;
let executor = ServiceHeadlessExecutor::try_new("http://127.0.0.1:4000")
    .map_err(|error| error.message)?
    .with_operator_task_budget(budget);
```

A step can override that default with `execution_budget` beside `task`, using
`kyuubiki.operator-task-request-budget/v1`. The policy has exactly
`schema_version`, `queue_timeout_ms` and `request_timeout_ms`; both phases require
integer encodings in `1..=600000`. Explicit nulls, unknown fields, strings,
booleans, decimal encodings and out-of-range values fail before dispatch instead
of falling back. The schema and sample are
`schemas/operator-task-request-budget.schema.json` and
`schemas/examples.operator-task-request-budget.json`.

`POST /api/v1/operator-tasks/execute` validates this envelope, forwards the queue
and RPC budgets to the Agent client, and echoes the accepted policy separately
from task identity. TaskIR digest and numerical configuration stay unchanged.
Budgeted requests require a checkpoint before replay after send/receive failure,
including pure solver tasks that otherwise have legacy idempotent routing.
Connection failure before dispatch may still select another candidate. Requests
without this envelope retain the service's existing defaults and routing policy.
These phase limits are not a global multi-Agent scheduler deadline or CPU kill
policy. Orchestra-local operators are not forcibly interrupted by them.

If native HTTP transport fails, the report uses
`kyuubiki.headless.operator_task_outcome_unknown` with `retryable: false` and
`retry_strategy: none`. The chain stops before downstream actions; inspect the
submitted task on Orchestra and its owner before an explicit rerun. Timeout is
not evidence of cancellation, nonexecution, or absence of a remote result.
Normal task-bound receipt validation still applies after a successful response.
Native batches apply this policy per task step, not as one overall batch budget;
it is not currently the `execute-batch` endpoint's envelope.

Local regressions cover a silent response beyond the old 30-second cutoff,
bounded stalled requests, slow-drip deadline exhaustion, invalid policy rejection,
unchanged signed tasks, full results larger than the status limit, queue cleanup,
and no post-dispatch replay to an idle peer. Modal cancellation stage observation
now uses the same 120-second execution budget instead of an unrelated 15-second
window. Model sizes and numerical tolerances remain unchanged. This resolves the
specific waiting mismatch exposed by the earlier loaded-host run, but does not
qualify remote performance, installed deployment or cancellation after disconnect.

#### Retained TaskIR dispatch inspection

`POST /api/v1/operator-tasks/inspect-dispatch` is a read-authorized, read-only
observation endpoint. Supply exactly `task_id` and the submitted `task_digest`;
caller-supplied hosts, ports and other fields are rejected. The native Rust SDK
exposes it without executing a new task or reusing the failed HTTP connection:

```rust
let observation = executor
    .inspect_operator_task_dispatch(task_id, task_digest)
    .map_err(|error| error.message)?;
assert_eq!(observation["automatic_replay_authorized"], false);
```

Before crossing the Agent RPC boundary, execution-mode TaskIR records an attempt
ID, RPC request ID, task/operator/program identity and a fingerprint of the chosen
Agent ID, address and registration session. It stores no input model, result,
token, raw address or raw session. A verified Agent response may become
`observed_executed`, `observed_failed` or `observed_blocked`; pre-connect failure
or explicit capacity rejection becomes `not_dispatched`. Malformed or mismatched
completion, transport loss and caller death remain unknown or
`dispatch_boundary_unconfirmed`. Responses are checked with the existing
task-bound completion gate before retaining a successful observation. The first observation is sealed, including unknown outcomes; later conflicts cannot rewrite it.

The journal is a separate bounded runtime sidecar, independent of SQL table
migrations: `operator-task-dispatches/*.json` under `KYUUBIKI_DATA_DIR` (or the
existing default runtime data root). One Orchestra process owns each journal
directory. SQLite, Postgres and memory backends share this file contract.
It has at most 512 records of at most 4,096 bytes each, plus at most one in-flight
replacement, with a 128-record window for unprotected confirmed-response history.
Unresolved records are never automatically evicted. Saturation stops new TaskIR
dispatch with `operator_task_dispatch_journal_full`, rather than deleting
unconfirmed ownership. Unknown generations, incomplete replacements, corruption,
symlinks or unavailable storage fail closed; there is no previous-generation
rollback. Local checksum checks detect accidental corruption, not hostile
filesystem tampering or cryptographic execution provenance. Atomic file
replacement and synced contents have local process-restart tests, not power-loss
or shared-directory multi-writer qualification. Current policy is visible in the
inspection response, not a new user-editable setting. Identical repeats verify storage without retention writes; conflicting finishes reject only the request. History reads/fences verify inventory and selected records, including empty queries. Detected damage requires repair/reload. Public receipt reads revalidate the exact observation after lookup; legitimate transitions/eviction return `operator_task_dispatch_observation_changed` without poisoning healthy history, while damage remains fail-closed. Errors contain no completion, and reads never authorize replay or renew retention. Managed native workflows retain exact attempt identities before RPC in the private recovery record (512 entries/512 KiB, no payloads/results); missing history after restart blocks, failed commits send no RPC, and unknown completion retains blocked evidence. Legacy native workflows lacking this evidence block explicitly. Active/recovery-blocked or inconsistent parent state protects history within the existing 512-record cap; matching ordinary terminal parents release it. Bounded metadata queries stay outside the journal process; failure stops admission without pruning/quarantine. Concurrent reservations may temporarily over-retain ordinary history within the hard cap. Joint store rollback remains open. See [public receipt revalidation](../reports/operator-dispatch-result-revalidation-20261013.md), [durable attempt evidence](../reports/workflow-native-dispatch-evidence-20261013.md) and [active history](../reports/operator-dispatch-active-retention-20261013.md).

Inspection resolves only the original fingerprint against currently configured
or registered targets. A changed address/session is not probed; registry mode
does not fall back to an unrelated default endpoint. At most four distinct
targets are probed, with 1.5-second connection limits, 2-second RPC waits and
1-MiB frames and at most 128 attempts, with explicit truncation metadata.
SDK HTTP observation uses a separate 20-second deadline. Only `describe_agent` is sent; no broadcast,
cancel, package operation, replay, pool health mutation or result publication
occurs. The descriptor is reduced to a matching active request's process ID,
generation and cancellation flag; raw Agent diagnostics are not echoed.

`original_endpoint_reports_active_request` is a current observation, not proof
of eventual completion. `request_not_observed_active`, unreachable/replaced
targets and `no_retained_dispatch` do not prove cancellation or nonexecution.
Process identity is observed at inspection time, not pinned before dispatch.
All responses have `automatic_replay_authorized: false` and `terminal_result_available: false`;
inspection is not a result cache or replay authority. Native graph admission blocks ambiguous outcomes regardless of
idempotent/checkpoint policy. Later claims require matching TaskIR, parent and original attempt. Managed native successes now retain a private verified handoff before publication: 32 entries, 512 KiB per receipt, 65,536 decoded JSON nodes per receipt and 2 MiB encoded bytes per parent, separate from solve/branch budgets. A later owned generation may reuse it with the Agent offline, but exact journal observation and unique original success remain mandatory. Public recovery exposes `native_result_checkpoint_policy` and `native_result_checkpoint_count`, not payloads. Full/oversize entries are omitted without eviction; missing handoff requires the original Agent receipt, otherwise recovery blocks without reexecution. Failed commits/corruption block even with skip-on-error; ordinary terminal states prune the handoff. See [native result handoff](../reports/workflow-native-result-handoff-20261013.md); controlled local restart evidence is not live Rust/installed/power-loss qualification.
Multiple dispatched attempts cannot choose a historical success; selection is rechecked after reading. See [attempt selection](../reports/native-workflow-attempt-selection-20261012.md).
Separately, small typed-solve artifacts are retained privately before publication: 32 entries, 512 KiB per output, 2 MiB encoded bytes per parent, with decoded/container JSON budgets.
Exact invocation digests and lossless output JSON preserve downstream TaskIR identity; claim/lease checks and atomic writes fence reuse. Ordinary terminal states prune artifacts.
Oversize output is uncached under the original replay policy; corrupt/changed checkpoints block, even with skip-on-error. Public recovery exposes limits/count, not payloads.
Successful conditions also retain 64 decisions/64 KiB per parent, without payloads: matching later claims reuse the selected port, while changed upstream input or failed commits block even with skip-on-error. Ordinary terminal states prune records; capacity omits new entries without eviction. Local transforms/joins still rebuild and confirmed journal history can age out. See [solve artifacts](../reports/workflow-solve-artifact-checkpoints-20261011.md) and [branch consistency](../reports/workflow-branch-checkpoints-20261011.md); neither grants exactly-once or general durable continuation. [Explicit native workflow encoding](operator-task-ir-digest.md#explicit-native-workflow-encoding-and-recovery) covers Rust authoring and lossless restart storage for diagnostic/scoring TaskIR nodes, not solve RPCs or local transforms; installed/remote qualification remains open.

Local tests cover bounded retention, corruption and partial writes, owner death,
read authentication, changed targets, probe/response limits, and a real two-Agent
chain. That chain times out a held TaskIR, restarts its owned temporary Orchestra
with the same journal directory, observes the same attempt, and verifies that
an idle request remains unknown. A later explicit rerun has its own attempt and
independent axial-bar correctness checks; the first attempt is not rewritten as
successful. Remote cancellation, authenticated deployed recovery and installed
acceptance remain separate gaps. Original-result retrieval is a separate opt-in
read below, not part of the inspection response. See
`schemas/operator-task-dispatch-record-v2.schema.json` (explicit nullable RPC job; legacy v1 remains readable without inferred cancellation),
`schemas/operator-task-dispatch-inspection.schema.json` and its sample.

#### Original TaskIR attempt result retrieval

After inspecting retained dispatches, explicitly choose an `attempt_id` and call
`executor.fetch_operator_task_result(&task, attempt_id)`. The Rust SDK verifies the
supplied TaskIR locally and sends only its ID/digest and the selected attempt to
`POST /api/v1/operator-tasks/fetch-dispatch-result`. This read-authorized route
resolves only the attempt's original configured Agent fingerprint, sends one
`fetch_operator_task_result` RPC, and never broadcasts, retries execution,
updates the dispatch journal or publishes a project/job result. Caller-supplied
destinations are rejected. RPC limits are 10-second waits, 1.5-second connections
and 9-MiB frames; the SDK has a 15-second total deadline and 10-MiB response limit.

Orchestra adds the random dispatch attempt ID to the RPC envelope, outside TaskIR
and its digest. Execution requests carrying that correlation reserve a
process-local Agent entry and retain the computation response before transport
delivery, including final typed cancellation/failure receipts. Task, digest,
operator, program, RPC ID, attempt ID and execution generation fence late
responses. Reusing a retained attempt ID marks it ambiguous and clears its result.
Preflight and requests without this correlation do not populate the cache.
Retrieval does not require the caller to upload the model again.

The read-only `task_result_retention` descriptor exposes 64 entries, 8 MiB per encoded response,
32 MiB total encoded responses, and 10 minutes from reservation creation; metadata and transient JSON allocations are additional.
Count pressure evicts oldest reservations, including pending entries; byte pressure evicts oldest retained responses.
Late completion cannot restore evicted entries. Oversized, unreadable or non-object responses become `result_not_retained`,
without blocking or truncating original execution. Responses allow 125 nested containers, reserving two for the fetch reply.
Admission decodes once outside the cache lock; its temporary JSON tree is outside the encoded-byte budget.
Fetch rechecks readability: unexpected decode or presence/status mismatch returns `task_result_retention_unavailable`,
never `receipt_retained` with null response. This neither repairs the cache nor replaces downstream completion/failure validation.
Reads do not renew age; expiry is reclaimed on the next cache operation. Agent restart clears the cache.
No result files, backups, input copies or automatic reruns are created. See [cache boundaries](data-lifecycle.html).
Retained responses may contain input echoes or sensitive output, not redacted journals: protect Agent transport and API read authorization.

`receipt_recovered` contains `completion` only after the existing task-bound
completion/failure gates pass, checked again by the Rust SDK. Its `outcome` may
be `executed`, `failed` or `blocked`; HTTP success alone is not execution success.
This proves the original computation response, not successful transport delivery,
durable receiver acknowledgement, published research results or scientific
qualification. The original journal observation remains unchanged. `pending`,
`not_retained`, `result_not_retained`, `attempt_identity_ambiguous`, missing/replaced
targets and invalid receipts have `outcome: unknown` and no completion. Responses
always keep `automatic_replay_authorized: false` and `publication_performed: false`.
There is no pre-dispatch boot pin, cryptographic provenance, exactly-once guarantee
or Agent-restart durability. Older Agents do not gain recovery by inference. See
`schemas/operator-task-dispatch-result.schema.json` and
`schemas/agent-task-result-retention.schema.json`.

Receipt validation is strict even when no result is available. The Rust SDK
requires all nine public-envelope fields, including explicit `completion: null`
for unknown outcomes, and rejects fields outside that v1 contract. If
request/process/generation fields are present, their identities and positive
integer generation must be valid; recovered receipts require all three.
Orchestra requires every native-envelope field and the exact fixed v1 retention
policy compiled from its schema. Missing `response` is not interchangeable with
explicit `null`; malformed policy or generation produces `agent_receipt_invalid`
with no completion, publication or replay authority. This is application-level
validation, not a general JSON Schema engine or cryptographic attestation.

Real source-chain regressions fill the actual 64-entry Agent cache, read the
oldest original receipt before the next explicit admission, and verify that
eviction still leaves that attempt unknown. A separate chain stops the original
Agent, removes its configured endpoint, then restarts the Agent: each stage
remains unknown without peer fallback, journal mutation or automatic execution.
Only an explicitly authorized new attempt can return a fresh result; it never
substitutes for the old receipt. This verifies safe loss of recovery availability,
not durable recovery across Agent restart. See
[the original-receipt boundary report](../reports/original-receipt-boundaries-20261007.md).

Execution batches separate `attempted_count`, `executed_count`/`ok_count`,
`blocked_count`, `error_count`, and `skipped_count`. The invariant is
`task_count = executed_count + blocked_count + error_count + skipped_count`.
Strict execution stops at the first noncomplete case and retains skipped case
ids. Independent execution may continue healthy cases without promoting the
blocked or failed ones. A validated failure declaring
`recovery.safe_to_continue_other_tasks: false` stops even independent execution
and retains skipped ids. Actual Agent results, failure recovery, and readiness
are retained.

Checkpoint archival requires unique, task-bound published results and consistent
completion metadata, not just `error_count == 0`. Package-resolution cases remain
recovery targets; readiness repair actions survive JSON checkpoint reload.
`resolve_incomplete_cases` covers mixed failed/blocked/skipped batches and keeps
valid completed cases out of the recovery target set. Inconsistent completion
metadata cannot archive and may require revalidating the whole batch. A recovery
plan does not itself execute or automatically retry any task.

See [Orchestra completion verification](../reports/orchestra-task-completion-20261005.md).
The API tests use controlled Agent receipts. The native `headless-live-test`
target additionally runs a real local Rust Agent through actual Orchestra HTTP:
a bar solve is compared with the independent FL/EA solution, invalid input is
repaired and recomputed, blockers/failures cannot create downstream projects,
and mixed-batch recovery targets and engine repair actions survive checkpoint
file reload. Modal 2D fixtures with 96/100 beam segments and a modal 3D fixture
with 100 segments retain full mode arrays before report compaction, compare
against independent roots, and check matrix residuals. Invalid 3D density fails
without consuming the Agent permanently; repaired input and a fresh digest
execute under the same task id. These are bounded unit-beam fixtures, not a
large-model performance benchmark or arbitrary-geometry qualification. The CLI's
nonzero blocked exit also preserves its requested report. This bounded local
chain does not replace external-package execution, authenticated or installed
deployment, Python/Elixir SDK parity, or scientific qualification.

SDK-local smoke coverage:

- [sdks/python/tests/test_smoke.py](../sdks/python/tests/test_smoke.py)
- [sdks/elixir/test/smoke_test.exs](../sdks/elixir/test/smoke_test.exs)
- [sdks/rust/tests/smoke.rs](../sdks/rust/tests/smoke.rs)

All three SDKs expose the same conceptual split:

- `ControlPlaneClient`
- `SolverRpcClient`
- `Session`
- `AgentClient`

## Rust Electrothermal Projection

The study-level Rust helpers have an explicit load-order contract:

1. `project_composite_dielectric_loss_to_heat` builds dielectric-only nodal
   loads, replacing seed loads. Its spatial RMS field comes from integrated
   electric energy, so opposing subcell fields do not erase dielectric heating.
2. `project_composite_solved_current_to_heat` or
   `project_composite_joule_heating_to_heat` adds selected conductor power to
   those loads. Finite cooling loads remain valid; evidence reports actual
   nodal increments rather than intended power alone.
3. Submit the resulting heat model to the solver, then use the existing
   thermal expansion projection or temperature-feedback helpers as needed.

The helpers return errors for nonfinite/negative powers, unrepresentable
increments, and missing contact/terminal heat mappings. They do not silently
drop interface losses or mutate the input seed on failure. Equal four-node
power lumping remains an approximation, not subcell source quadrature. See the
[bounded regression report](../reports/composite-heat-projection-20260920.md).

For temperature feedback, `composite_feedback_relative_change` preserves
`abs(current - previous) / previous` for finite non-negative values with a
positive previous value, even below machine epsilon. Zero-to-zero is `0`;
zero-to-positive is explicitly `1`. Invalid inputs or an unrepresentable ratio
return infinity and cannot satisfy convergence. This is not a dimensional
absolute-power tolerance.

`assess_composite_electrothermal_feedback` recomputes temperature residuals,
combined dielectric/Joule loss changes, and per-region conductivity changes
from the trace before accepting its convergence flag. An inconsistent trace is
an error; an empty trace is `missing`; a valid unconverged trace is `fail`.
The native study runner reports the failed iteration/stage and does not mutate
the input models. A failed iteration budget is not proof of convergence. See
the [feedback regression report](../reports/composite-feedback-convergence-20260923.md)
for an analytic fixed-point cross-check and the limits of this validation.

`project_composite_heat_to_thermal` and
`project_composite_temperature_dependent_expansion` share a same-mesh identity
contract: complete nonempty node sets, unique nonblank IDs, result indices that
match the retained heat input, finite temperatures and matching coordinates
within `1e-12 m`. Reordering arrays does not change node identity. Expansion
also checks unique element IDs and matching cyclic quad connectivity rather
than comparing raw array indices. This is not remeshing/interpolation.

Temperature differences and adjusted expansion coefficients must remain
representable. Zero coefficients remain valid; silent underflow of a nonzero
coefficient is rejected. The current thermal-plane solver requires non-negative
expansion coefficients, so unsupported negative reference/adjusted coefficients
now fail in the SDK rather than after dispatch. See the
[temperature-transfer regression report](../reports/composite-thermal-projection-20260923.md)
for real heat-to-structural solves and a bounded local mapping microbenchmark.

The `composite_heat_cross_validation*` and `composite_heat_mesh_convergence*`
assessments normalize temperature errors by the analytic rise above the fixed
35 C boundary, not the total Celsius temperature. True zero heat requires an
exact reference-temperature match; positive heat whose predicted rise cannot
be represented above that reference cannot pass as zero heat. Invalid material
values, negative generation and malformed/nonfinite mesh samples are `fail`;
an otherwise valid, incomplete refinement prefix is `missing`.

The fallible distributed/regional heat-refinement builders reject invalid
conductivities and unrepresentable source assembly. Regional power is checked
at each nodal increment, per layer and over the whole model; a small source
cannot silently disappear at a shared interface behind a larger source. The
legacy infallible interface-load fixture builder still returns model requests;
the solver validates those requests before execution. These are fixed-geometry,
ideal shared-node interfaces, not contact-resistance or cooling models. See the
[layered heat validation report](../reports/composite-heat-interface-validation-20260923.md).

For actual finite interface resistance, the existing planar heat operators now
accept `contact_interfaces` describing matching edges with independent nodes.
The headless payload/plan path is unchanged, and temperature handoff preserves
the jump between coincident nodes with distinct IDs. See the
[thermal contact operator contract](thermal-contact-operator.md) for SI units,
the complete input model, output fields, deployment requirements and limits.
This is separate from the ideal-interface three-layer analytic reference above.

## Design goals

- protocol-driven rather than implementation-driven
- GUI-independent: Workbench is one client, not the runtime owner
- simple JSON payloads for AI-generated requests
- usable in cloud, distributed, and direct headless LAN deployments
- small enough to embed into agent runtimes without dragging UI dependencies
- explicit auth and error surfaces so higher-level agent loops can branch safely
- no hidden dependency on Workbench component state, browser-local settings, or
  GUI-only lifecycle hooks for core backend calls

## First-cut capabilities

### Control plane

- `GET /api/health`
- `GET /api/v1/protocol`
- `GET /api/v1/protocol/agents`
- `GET /api/v1/workflows/catalog`
- `GET /api/v1/operators`
- `POST /api/v1/operator-tasks/prepare`
- `POST /api/v1/operator-tasks/execute`
- `POST /api/v1/operator-tasks/execute-batch`
- `GET /api/v1/jobs`
- `PATCH /api/v1/jobs/:job_id`
- `DELETE /api/v1/jobs/:job_id`
- `POST /api/v1/fem/*/jobs`
- `POST /api/v1/workflows/catalog/:workflow_id/jobs`
- `POST /api/v1/workflows/graph/jobs`
- `GET /api/v1/jobs/:job_id`
- `POST /api/v1/jobs/:job_id/cancel`
- `GET /api/v1/results`
- `GET /api/v1/results/:job_id`
- `GET /api/v1/results/:job_id/chunks/:kind`
- `PATCH /api/v1/results/:job_id`
- `DELETE /api/v1/results/:job_id`
- `GET /api/v1/export/database`
- `GET /api/v1/export/security-events`
- `GET /api/v1/export/security-events.csv`

### Solver RPC

- `ping`
- `describe_agent`
- `release_operator_package_job`
- `solve_bar_1d`
- `solve_truss_2d`
- `solve_truss_3d`
- `solve_solid_tetra_3d`
- `solve_plane_triangle_2d`
- `cancel_job`

### Summary cross-check gates

The Rust functions `material_validation_quality_gate` and
`material_validation_repair_hint` consume
`kyuubiki.summary_tolerance_validation/v1` reports. A pass requires an explicit
`validation_passed: true`, a positive `validation_checked_field_count`, a zero
`validation_failed_field_count`, and a valid `validation_missing_field_count`
consistent with `validation_fail_on_missing` (default: true). If failure details
are supplied, they must be an empty array for a pass. Missing or malformed
success metadata is not inferred as success.

Recognized reports that fail these checks produce a violating gate and a repair
hint, even if their raw pass flag is true. Oversized blocking counts saturate
rather than overflowing. The resulting reliability summary drives
`repair_validation` in the next-round plan instead of advancing the research.
A different report contract returns `None`, which is not evidence of a pass.

The producer requires at least one actual numeric comparison even when missing
fields are optional. See the
[book's summary cross-check contract](./book-ch05-workflow-and-operators.html#summary-validation)
for field selection, tolerance defaults, non-finite failures, and explicit
workflow recovery. Summary agreement alone does not certify physical accuracy.

### Large model and result artifacts

Large service submissions do not expand a complete FEM model into the Elixir
process or one solver RPC frame. The control plane streams the model into its
SHA-256 store and sends a `kyuubiki.model-artifact-ref/v1` reference to the
selected Rust Agent. The Agent verifies the declared byte length and digest
before decoding it; [field graph decoding](graph-entity-input-normalization.md) shares object/ID rules across ten inline/file routes, including the [advection-diffusion service chain](advection-diffusion-service-chain.md), [explicit upwind metrics](advection-diffusion-upwind.md) and [native stabilized research decisions and recovery](advection-diffusion-research-chain.md).

When a solve was sourced from a model artifact, its result follows the same
bounded transport rule. The Agent serializes directly to a temporary file,
uploads `application/vnd.kyuubiki.result+json`, and returns a compact
`kyuubiki.solver-result-reference/v1`. Job storage retains that reference;
native `result_fetch` now returns actual physical JSON through [bounded verified
readback](headless-result-artifact-readback.md), default 64 MiB with explicit
reference-only mode for larger results. Metadata/content endpoints remain:

- `POST /api/v1/model-artifacts`
- `GET /api/v1/model-artifacts/:artifact_id`
- `GET /api/v1/model-artifacts/:artifact_id/content` for an authenticated Agent
- `POST /api/v1/result-artifacts` for an authenticated Agent
- `GET /api/v1/result-artifacts/:artifact_id`
- `GET /api/v1/result-artifacts/:artifact_id/content`

The active limits and storage namespaces are published by `GET /api/health`.
`KYUUBIKI_MODEL_ARTIFACT_MAX_BYTES`, `KYUUBIKI_RESULT_ARTIFACT_MAX_BYTES`, and
`KYUUBIKI_ARTIFACT_TEMP_RETENTION_SECONDS` keep the disk policy explicit.
`KYUUBIKI_MODEL_ARTIFACT_MAX_BYTES` is one cross-process transport contract and
must resolve to the same value in Orchestra, the Headless caller, and the Rust
Agent. The fail-closed default is 512 MiB. Raising it therefore requires an
explicit capacity decision for all three processes rather than a server-only
override. Headless callers count JSON bytes without allocating a second
in-memory serialized copy and stream large models through a temporary file;
Agents likewise stream downloads to disk before digest verification and
decoding.

Installer exposes this contract as **Model artifact limit (bytes)** on every
remote Agent launch profile and persists it in the remote node registry as
`model_artifact_max_bytes`. Both orchestrated and offline Mesh launches export
the value to the Agent process. A large-artifact deployment is aligned only
when the same byte value is also configured for Orchestra and the Headless
caller; leaving the Installer field empty resolves to the explicit 512 MiB
default, while zero is rejected.

If the serialized model exceeds the active client limit, Headless fails before
upload with `kyuubiki.headless.model_artifact_limit_exceeded` at the
`artifact_upload` stage. The failure is non-retryable until all three process
limits are aligned or the model is reduced; automation never needs to parse
the byte-count prose to distinguish this contract failure.

Large heat and electrostatic plane models may omit node and element `id`
fields. The Agent assigns stable index-derived IDs (`n0`, `n1`, `e0`, `e1`,
...) after decoding either inline JSON or an immutable model artifact, while
preserving every non-empty caller-supplied ID. Other missing solver fields fail
closed as `invalid_solver_params` at the `agent_decode` stage, so automation
can repair the model instead of retrying an invalid request.

Headless SDKs must use the runtime control-plane endpoint for artifact-backed
models, not the local GUI frontend. Known local frontend URLs fail fast before
upload with `frontend_proxy_artifact_limit` at the `artifact_upload` stage;
small inline requests remain available to GUI development routes. This keeps
large transport out of Next.js request cloning and preserves frontend/runtime
separation.

Large solves also use two separate server-side timing contracts. Agent capacity
waits are governed by `KYUUBIKI_AGENT_QUEUE_TIMEOUT_MS`; artifact-backed execution
is governed by `KYUUBIKI_ARTIFACT_EXECUTION_TIMEOUT_MS`. Static endpoints pass
through the same capacity gate as registered endpoints, so concurrent 1M jobs
queue instead of opening unbounded solver connections. `job_wait.timeout_ms` is
only the SDK polling budget and never silently overrides either server budget.
With the explicit `resume_policy: "server_deadline"`, it becomes one observation
window: the SDK keeps polling the same `job_id` while the server timing contract
is active, without resubmitting work. `max_total_timeout_ms` remains a mandatory
client-side ceiling for that policy; `direct_mesh_pipeline` uses 60-second
windows and a one-hour total ceiling. Successful waits expose `wait.policy`,
`poll_attempts`, `resume_count`, and `elapsed_ms` for automation and benchmarks.
Polling uses `/api/v1/jobs/:job_id/status`, which never embeds solver results;
`result_fetch` retrieves the result once and does not retain a duplicate `raw`
mirror. Full values remain available for downstream step bindings, while run
reports summarize oversized arrays. This prevents report size from scaling with
repeated copies of a solver result.
In the native Rust service executor, the wait deadline also bounds DNS,
connection retry backoff, writes, and reads; receiving a few more bytes does
not restart the budget. Fixed waits never issue another poll after their
window expires or accept a completion that arrives after that deadline.
For `server_deadline`, a previously observed, still-active server timing grant
can authorize an in-flight read across a soft window, but never beyond
`max_total_timeout_ms`. That grant ages locally while the client waits; stale
timing cannot indefinitely renew observation. No timing means no extension.
System DNS lookups are not cancellable, so at most four may remain outstanding
per process; late DNS answers are discarded and cannot send requests. Job
status responses are limited to 8,000,000 bytes including HTTP headers.

A wait timeout ends observation, not server-side execution. Retain the
accepted `job_id`, inspect `job_fetch`, and resume `job_wait` on that ID if
appropriate. Do not replay the submit step or the whole
`solve_and_wait_from_model_version` action to recover a polling timeout.
Malformed timing values, zero budgets, and conflicting timing aliases fail
validation rather than silently falling back to defaults. The composite
solve-and-wait action validates these options before loading or submitting a
model; both snake_case and camelCase wait keys retain the same behavior.
These transport guarantees currently describe the native Rust service
executor used by the reference runner, not a new cross-language parity claim
for the independent clients in `sdks/`.

Inspect `job.status_detail.timing` for `effective_timeout_ms`,
`job_submission_deadline`, `execution_started_at`, and `effective_deadline`.
The timing object also exposes `queue_wait_ms`, `execution_elapsed_ms`, and
`total_elapsed_ms`; SDK callers must not recover these values from log text.

Every Headless run report exposes `execution_summary`. It folds repeated
submit, wait, and fetch observations into one latest timeline per `job_id`.
Failed execution steps emit a `kyuubiki.headless-failure-receipt/v1` record
with a stable error code, failure stage, retryability, retry strategy, and
recommended recovery action. SDKs should branch on those fields instead of
matching human-readable error messages.

Development source launches use debug Agents by default. Qualification runs
must set `KYUUBIKI_AGENT_BUILD_PROFILE=release`; installed runtime payloads are
already release binaries. This distinction is material at million-node scale
and must be recorded with benchmark evidence.

## Intended AI use

For AI agents, the recommended flow is:

1. Query the control-plane protocol descriptor.
2. Inspect reachable agents or direct endpoints.
3. Generate a JSON payload for the desired FEM study.
4. Submit through the control plane or directly over solver RPC.
5. Poll and stream progress until completion.

The SDKs are deliberately thin wrappers over public contracts so higher-level AI
planning layers can stay language-agnostic.

They now also expose a small workflow layer:

- submit one job by solve kind
- submit many jobs in sequence
- plan headless workflow execution before submission, including runtime style,
  engine mix, step bindings, executor compatibility, and required
  sensitive/destructive confirmations
- generate Rust-driven material screening workflows, starting with a thermal
  heat-spreader candidate comparison for Aluminum 6061, Copper C110, and
  in-plane pyrolytic graphite
- generate structural panel material workflows over aluminum, steel, and carbon
  fiber candidates without opening the Workbench
- submit the built-in material envelope workflow through the Orchestra catalog
  with the `material_study_envelope_catalog` template
- keep an offline material envelope graph path available through
  `material_study_envelope_ranking` when a client cannot rely on the catalog
- build material research reports from headless result payloads, with explicit
  metric specs, weighted ranking, and visible missing-metric warnings
- expose optimization profiles as first-class report contracts, including
  score formulas, constraints, normalized metric scores, and weighted
  candidate contributions
- validate workflow graphs and workflow dataset contracts before submission,
  including duplicate dataset values, unresolved graph references, port/edge
  mismatch, unsupported data classes, empty schema refs, and semantic/artifact
  drift
- poll the control plane for completion or solve directly over solver RPC
- run a study and fetch its result bundle in one call, or page through large results
- classify failures for Agent policies and retry only transient errors, not auth or logic errors
- execute Operator TaskIR envelopes and `quality_execution_batch` files without Workbench
- check the Agent's digest, runtime protocol, ABI, operator ID and package-fetch constraints before dispatch

Read `headless_bridge.headless_entrypoints[0].solver_execution_capability`
on the connected Agent. This source admits `solve.bar_1d`, `solve.beam_1d`,
`solve.thermal_beam_1d`, `solve.nonlinear_spring_1d`, `solve.modal_frame_2d`
and `solve.modal_frame_3d`. Use the matching RPC entrypoint; central fetch
does not bypass authority/package checks. Direct RPC support is not TaskIR support.
In Rust, Python and Elixir synchronous model plans, inspect the retained step
output on failure. Reconcile partial cases by ID and digest before resuming;
do not retry the whole batch. See [local SDK trials](../reports/solver-taskir-completion-20261228.md)
and [modal TCP evidence](../reports/modal-agent-taskir-reliability-20261002.md), not installed or remote qualifications.

Rust material reports can be generated headlessly:

```bash
kyuubiki-material-report heat-spreader --results results.json --out report.json --json
kyuubiki-material-report thermo-shield --results thermo-results.json --out thermo-report.json --json
kyuubiki-material-report thermo-shield --results thermo-results.json --profile profile.json --json
kyuubiki-material-report structural-panel --results structural-results.json --json
kyuubiki-material-report structural-panel --results headless-run-report.json --json
```

Material envelope automation now has two explicit SDK paths:

- `material_study_envelope_catalog`
  submits `workflow.material-study-envelope-ranking-json` through
  `workflow_submit_catalog`, then waits and fetches the result. This is the
  preferred path for normal Orchestra-connected deployments because the graph
  remains owned by the central workflow catalog. Rust, Python, and Elixir SDKs
  expose request helpers for this catalog-first path.
- `material_study_envelope_ranking`
  submits an inline workflow graph through `workflow_submit_graph`. This is the
  fallback path for offline or decentralized runs where the catalog is not
  reachable.
