# Security Notes

Kyuubiki is still in an engine-building phase, so the default local developer
experience is intentionally low friction. For anything beyond a trusted local
machine or small trusted LAN, enable the guardrails below.

Security-sensitive paths are explicitly marked later in this document under
`Security-Sensitive Modules`.

## Credential storage stance

Kyuubiki should treat credentials as product-owned sandbox state, not as
ordinary project files and not as implicit system-global state.

The current contract is visible through:

```bash
cargo run -p kyuubiki-installer -- credential-storage
```

Default mutable credential material belongs under:

- `.kyuubiki/credentials/installer/certificates`
- `.kyuubiki/credentials/installer/remote-trust`
- ignored integration fixture runtime paths for local throwaway keys only

Platform credential backends are intentionally different:

- file-backed desktop credentials use Kyuubiki-owned sandbox files under `.kyuubiki/credentials`
- desktop Hub model keys are session-only by default. Explicit **Save on device**
  uses the native credential service (Keychain on macOS, Credential Manager on
  Windows, Secret Service on Linux) under `com.kyuubiki.hub.model.v1`. The
  account is scoped to a protocol and a digest of the exact HTTPS completion
  URL. Picker preferences can also include a model ID and last response time,
  never a token, token fingerprint or credential revision. Never put secrets in
  an address. A typed key overrides the saved one for the session unless saved.
- Hub restores the picker on startup without unlocking the vault. Opening
  model controls or reviewing an AI study can trigger an OS prompt. Only the
  native Hub holds the unlocked saved record. It checks a random revision and
  reuses one connection for up to 15 idle minutes or one hour total. A new
  binding, explicit device check, replace, delete, or a matching HTTP 401/403
  invalidates that unlock. An in-flight request can still finish.
- After changes outside this Hub process, use **Check saved key** to refresh
  immediately; an already unlocked copy can otherwise remain valid until
  expiry. Revoke at the provider to invalidate a key, not just on this device.
  No plaintext fallback exists when the vault is locked.
- browser shells use in-memory or remote-session state and must not persist
  private keys locally
- mobile WebView shells use platform secure storage through the native shell,
  and the frontend receives opaque credential handles plus configured state
  instead of raw secret bytes

Denied or discouraged roots include:

- `~/.ssh`
- system configuration directories such as `/etc` or `/usr/local/etc`
- generic app-support folders when they hide behavior from Kyuubiki integrity
  checks
- old project configuration paths such as `config/certificates`

The design goal is sandboxed ownership: Kyuubiki may use OS services, but the product contract must still describe where credentials live,
which component owns them, whether they are mutable, and how they are excluded
from git and ordinary project export.

For mobile systems, the sandbox contract is not a filesystem path promise. It
is a capability promise: iOS and Android shells may bind to Keychain,
Secure Enclave, or Keystore-style services, but Workbench and Hub should only
see a stable credential handle, fingerprint metadata, and configured/not
configured state.

## Current security model

### Workbench and Headless client boundaries

Workbench keeps control-plane, cluster, direct-mesh, and assistant credentials
in process memory. Settings serialization removes secret-shaped fields and
startup discards the retired session slot without reading it. Old preference fields
are never used for authentication, even if the browser blocks cleanup. Route-scoped auth tests
also prove that control-plane tokens are not attached to direct-mesh requests,
and vice versa. Imported language-pack text is rejected before state mutation
when it contains script, event-handler, JavaScript URL, or browser-storage
shapes. The Tauri shell retains a window-scoped command allowlist and a CSP that
forbids remote script execution, objects, foreign framing, and `unsafe-eval`.

Rust, Python, and Elixir Headless auth descriptors validate header names and
values before opening a connection. Their standard debug or inspection forms
redact the credential value, while the native Rust service executor reports
only whether a token is configured. CRLF, control characters, embedded
whitespace, empty values, and oversized headers fail without returning the
rejected token. The repeatable local evidence is retained in
`releases/usability-evidence/2.15.0/system-security-qualification.json`; it does
not claim mobile secure-storage implementation, installed cross-platform
penetration testing, or multi-host adversarial qualification.

### Supply-chain dependency guard

Dependency updates are part of the security boundary, not just build hygiene.

The current gate is:

```bash
make audit-dependencies
```

It runs a self-test first, then checks:

- npm production lockfiles with `npm audit --omit=dev --package-lock-only`
- Rust workspace and desktop-shell lockfiles with RustSec `cargo audit`
- Hex package retirement and vulnerability checks with `mix hex.audit`
- Hex locked-version vulnerability checks against the OSV `Hex` ecosystem

The checked `package-lock.json` and `Cargo.lock` files for shipped frontend,
desktop, SDK, and Rust workspace surfaces must stay reproducible. Do not remove
lockfiles from review just because the source package manifests look small.
The OSV lane batches every package/version pair parsed from `mix.lock`, binds
its cache to the lockfile SHA-256 and exact advisory source, and only permits a
cache no more than 24 hours old when the live HTTPS query is unavailable.
Future-dated caches, pagination, response-count drift, stale exceptions, and
unknown advisories fail closed. Its endpoint, timeout, cache path, and
freshness window are visible in `config/dependency-audit-lockfiles.json`; the
cache itself lives under ignored project `tmp/` state rather than a hidden
user-system directory. Only packages from explicitly listed Hex repositories
are sent to the configured advisory endpoint; the default list contains only
the public `hexpm` repository, so a future private dependency cannot leak its
name through this audit by accident.

#### Orchestra HTTP adapter isolation

The web control plane uses Bandit as its Plug server and no longer resolves the
Cowboy/Cowlib protocol stack. This removes the lock-bound Cowlib advisory
exceptions instead of treating application-level reachability checks as a
permanent substitute for an upstream fix. Plug rejects CR, LF, and NUL bytes in
response header values before they reach the adapter, while explicit Bandit
limits bound HTTP/1 headers, HTTP/2 header blocks, reset rates, and WebSocket
frames. The dependency audit contract requires an empty Hex mitigation list so
future advisory exceptions cannot become an unnoticed baseline, and rejects
the legacy Cowboy, Cowlib, Ranch, and Plug.Cowboy packages if they reappear in
the lockfile.

The Bandit dependency floor is 1.14.1, which includes the October 26, 2026
upstream HTTP/1, HTTP/2 and WebSocket security fixes and the October 28 HTTP/2
request-body memory amplification fix
([GHSA-pxjf-g536-7r93 / CVE-2026-116078](https://github.com/mtrudel/bandit/security/advisories/GHSA-pxjf-g536-7r93)).
Version 1.14.0 is explicitly excluded rather than added to an advisory ignore
list. Tests check the declared
constraint, locked version and loaded application version together. Bounded
loopback HTTP probes also reject bare CR/LF in chunk extensions and accept
valid chunk formats through the real adapter with the production protocol
limits. These probes are regression checks, not a complete resource-exhaustion
qualification; live dependency audits remain required.

The installed Orchestra takeover qualification still binds both release
instances to loopback. It proves packaging, activation, lease fencing, process
recovery, and cleanup; public-network exposure additionally requires the normal
authentication, TLS termination, rate limiting, and reverse-proxy controls.

### Fuzz-smoke guard

Kyuubiki now has a deterministic fuzz-smoke lane for workflow, operator task,
RPC, operator package, update metadata, and remote deployment metadata security
boundaries, plus credential storage contracts:

```bash
make fuzz-smoke
```

This is not a replacement for future long-running `cargo-fuzz` / libFuzzer
campaigns. It is the CI-friendly baseline that can run on every developer
machine without extra tool installation. The current lane covers these
boundaries:

- typed graph execution, with mutated schema versions, node and edge IDs, port
  shapes, operator IDs, graph topology, and JSON input artifacts
- JSON decode ingress, where malformed request-shaped values and arbitrary JSON
  are decoded before the engine accepts or rejects each case
- JSON byte ingress, where request-shaped payload bytes and arbitrary byte
  streams exercise the same decode-to-execute boundary that future native
  fuzzers should target
- operator Task IR ingress, where mutated request-shaped JSON and raw byte
  payloads exercise digest computation, digest verification, and execution
  summary construction without running an operator
- RPC ingress, where mutated request-shaped JSON and raw byte payloads exercise
  request decode, method classification, and safe lightweight parameter parsing
  without dispatching solver execution
- operator package manifest ingress, where mutated manifest-shaped JSON and raw
  byte payloads exercise file read, JSON decode, and package manifest validation
  without loading native libraries
- installer update catalog ingress, where mutated channel metadata and raw byte
  payloads exercise channel selection, visible-rule parsing, artifact reference
  parsing, and version comparison without downloading or applying updates
- remote artifact manifest ingress, where mutated delivery metadata and raw byte
  payloads exercise manifest decode, re-encode, and rendering without SSH,
  remote mutation, or native execution
- credential storage contract ingress, where mutated sandbox ownership metadata
  and raw byte payloads exercise contract decode, re-encode, and rendering
  without reading, writing, or exporting secret material
- remote host trust plan ingress, where mutated SSH trust metadata and raw byte
  payloads exercise trust-plan decode, re-encode, and rendering without writing
  known_hosts or opening SSH sessions
- remote SSH fixture metadata ingress, where mutated fixture plans, command
  reports, and raw byte payloads exercise decode, re-encode, rendering, and
  secret-token scanning without executing `ssh`, `scp`, or containers
- remote deployment metadata ingress, where mutated deployment plans, journals,
  dry-run reports, and raw byte payloads exercise decode, re-encode, and
  rendering without remote mutation or agent startup
- central store contract ingress, where malformed config JSON, repo-path
  traversal, inline database credentials, and SSH password-shaped fields are
  rejected before central store contracts can claim readiness
- central readiness report ingress, where hostile reports cannot silently mark
  central service writes, endpoint coverage, schema coverage, or publish
  pipeline readiness as safe
- language pack catalog ingress, where pack paths must remain repo-relative and
  cannot traverse out of the language-pack validation roots, and pack text must
  not contain HTML, JavaScript URL, inline event-handler, browser-storage, or
  script-evaluation shapes before UI text is accepted; the Workbench and Hub
  local import controllers mirror the same unsafe-text rejection before a pack
  or override registry can enter client state

These checks verify that protocol boundaries do not panic while accepting or
rejecting each case.

Run it when changing:

- `workers/rust/crates/engine/src/workflow_security.rs`
- workflow graph execution or validation code
- `kyuubiki_protocol` workflow graph structs
- operator Task IR digest, summary, verifier, or protocol decode code
- RPC request, method, descriptor, or parameter decode code
- operator package manifest, package discovery, or package preflight code
- installer update catalog, update source, channel selection, or artifact
  metadata parsing code
- remote deployment artifact manifest, dry-run, or metadata rendering code
- credential storage contract, mobile credential handle, or sandbox ownership
  metadata code
- remote host trust, known-host pinning metadata, or SSH trust-mode planning code
- remote SSH fixture plan, command-shape report, or local fixture metadata code
- remote deployment plan, journal, dry-run report, or execution preflight
  metadata code
- central store contract, publish policy, publisher policy, artifact admission,
  publish pipeline, or central database readiness contract code
- central readiness report generation, publish pipeline report rendering, or
  self-host central service readiness gates
- language pack catalog, Workbench or Hub local import handling, imported pack
  metadata, downloaded pack metadata, override registries, or localization
  distribution code
- JSON budget limits, artifact parsing, protocol decode, or graph import/export
  paths

Future native fuzzing should reuse the byte ingress boundary first: untrusted
graph, artifact, Task IR, RPC, package, and update metadata bytes enter through
protocol decode, then the workflow security guard, Task IR verifier, RPC
dispatcher, package manifest validator, or update planner must reject malformed
or over-budget inputs before execution, native library loading, SSH, secret
access, known-host mutation, fixture container startup, remote mutation, agent
startup, central-store readiness promotion, download, or apply.

### Protocol ingress security qualification

The retained protocol qualification turns the Task IR and RPC fuzz-smoke lane
into a versioned, machine-verifiable release artifact:

```bash
make qualify-protocol-validation
```

The v2 qualification contract requires 9 named fail-closed boundaries, at least
132 protocol tests, 56 advertised RPC method round trips, 5 Task IR examples, and
1,280 deterministic JSON and byte-ingress fuzz cases. It also verifies that all
retained Task IR fixtures reject digest tampering and that structural rejection
paths retain machine-readable error codes.

This qualification is scoped to the protocol ingress and retained-evidence
modules. It does not qualify GUI authorization, credential storage, transport
authentication, Agent isolation, installer remote execution, external
penetration resistance, or long-running native fuzz campaigns. Those surfaces
must retain their own contracts and evidence instead of inheriting this result.

### Operator TaskIR admission

Legacy TaskIR digest verification detects declared-field changes distinguishable
by fixed-15 encoding; tiny or adjacent floats can still alias. Orchestra's native
workflow adapter adds an exact invocation binding for receipt reuse. Explicit
`typed-ieee754-v2` tasks additionally bind decoded binary64/int64/uint64 values,
with independent control-plane, Rust SDK and Agent recomputation. Unknown or
malformed encoding selectors fail closed, not back to legacy. Defaults remain
legacy pending default adoption and installed-peer recovery rollout. Explicit
native workflow selection binds an immutable lossless execution envelope;
source restarts retain successful solves, branch decisions and original receipts,
while missing receipts still block without replay. No old record is resealed. Typed task
dispatch requires an explicit encoding capability and RPC method, not unknown
or role-only peers; transport failure does not authorize a legacy downgrade.
Capability metadata and neither digest encoding are authorization decisions or
arbitrary-precision decimal identity.
See [typed digest scope](operator-task-ir-digest.md#typed-binary64-task-digest).
Before package fetch or execution, the control plane, Headless SDK, and Agent apply the
language-neutral `kyuubiki.operator-task-admission/v1` policy.

The admission report fails closed when:

- authority mode, execution mode, fetchability, and package source disagree
- a central package reference does not name the declared operator
- local or offline authority attempts to resolve an `orchestra://` package
- `local_bundle` does not use a `bundle://` package
- cache scope is missing or unsupported
- placement tags or required capabilities are malformed, duplicated, or over
  their routing budget

Rejected tasks retain `operator_task_admission_rejected`, the exact field and
violation codes, a non-retryable recovery action, and
`safe_to_continue_other_tasks = true`. This boundary does not yet prove that a
network peer is the configured Orchestra; transport authentication and active
`orch_id` binding remain independent checks.

### Control plane

The orchestrator can now enforce an API token for:

- mutating HTTP routes
- cluster registration routes

Supported request headers:

- `Authorization: Bearer <token>`
- `x-kyuubiki-token: <token>`

Environment variables:

- `KYUUBIKI_API_TOKEN`
- `KYUUBIKI_CLUSTER_API_TOKEN`
- `KYUUBIKI_CLUSTER_ALLOWED_AGENT_IDS`
- `KYUUBIKI_CLUSTER_ALLOWED_CLUSTER_IDS`
- `KYUUBIKI_CLUSTER_REQUIRE_FINGERPRINT=true|false`
- `KYUUBIKI_CLUSTER_TIMESTAMP_WINDOW_MS`
- `KYUUBIKI_PROTECT_READS=true|false`

Behavior:

- no token configured
  local-friendly mode, reads and writes are available only to loopback callers
- token configured
  mutating routes require the control-plane token
- token configured on non-local deployments
  read routes are also protected by default unless `KYUUBIKI_PROTECT_READS=false`
- cluster token configured
  cluster registration, heartbeat, and removal routes require the dedicated cluster token
- cluster agent allowlist configured
  only registered agent IDs in the allowlist may join or heartbeat
- cluster ID allowlist configured
  cluster routes require a matching allowed `cluster_id`
- cluster fingerprint required
  cluster routes require `x-kyuubiki-agent-fingerprint`, and an already-registered agent ID may only heartbeat or unregister with the same fingerprint
- cluster token omitted
  remote cluster routes do not fall back to `KYUUBIKI_API_TOKEN`; only loopback callers keep the local-development path
- cluster timestamp header present
  cluster routes reject stale requests outside the configured timestamp window
- cluster nonce header present
  cluster routes require `x-kyuubiki-cluster-nonce` and reject replayed
  nonces within the active timestamp window
- `KYUUBIKI_PROTECT_READS=true`
  read routes should also be considered protected in deployment policy

Protected read routes now include:

- `/api/health`
- `/api/v1/orchestra/lease`
- `/api/v1/protocol*`
- `/api/v1/agents`
- `/api/v1/jobs*`
- `/api/v1/results*`
- `/api/v1/export/database`
- `/api/v1/projects*`
- `/api/v1/models*`
- `/api/v1/model-versions*`

### Orchestra ownership fencing

Multi-instance control planes use the `kyuubiki_orchestra_leases` table as a
compact active-owner boundary. Acquisition and renewal are database-atomic,
every takeover increments a fencing token, and protected workflow writes lock
and recheck the unexpired lease before mutating job or result state. A second
live instance remains standby; a stale token returns `orchestra_lease_lost`.
Release preserves the row as expired rather than resetting its fencing history,
and rejected standby submissions remove their newly allocated queue record.

Lease-store timeout or connection loss fails closed. The coordinator stops its
tracked runners and retries election instead of continuing with cached owner
state. Raw lease queries follow the currently selected repository pool, sharing
the same transaction as protected checkpoint writes. A dynamic repository must
not check a lease in the default pool while writing elsewhere.
`KYUUBIKI_ORCHESTRA_INSTANCE_ID` is an identity, not a credential; it
must be unique per concurrently running Orchestra but does not replace API,
cluster, database, or transport authentication.

The retained network-partition qualification gives primary and standby
independent database tunnels, removes only the primary path, and proves that the
still-running primary exposes no cached owner token. Standby takes a higher
token, and after reconnection the former owner remains standby and rejects a
valid workflow submission. `/api/v1/orchestra/lease` exposes only the local
Coordinator snapshot so fencing can be diagnosed while broader health
components are blocked on the unavailable database.

Long-running takeover uses request-generation-scoped Agent cancellation for
transport loss. A broken heartbeat from the fenced owner can cancel only its
own execution request, not a replacement request carrying the same workflow job
ID. Explicit operator cancellation remains job-scoped. Legacy workflow envelopes
canonicalize integral JSON floats before hashing. Explicit typed native workflows
instead store one canonical execution JSON string: PostgreSQL JSONB cannot fold
integer/float pairs or signed zero inside it. No old record is silently resealed.

Job, status, result and result-chunk reads, job/result lists, workload discovery,
database export and project-bundle export return HTTP 503 with the opaque
`analysis_store_unavailable` error when their store is unavailable, rather than
an empty success, false not-found response or uncaught storage exception. The
direct control-plane helpers return the same domain error. Restored reads do not
resubmit work, rewrite results or authorize retrying an ambiguous write. This
boundary handles known storage failures; unrelated programming errors still fail.
Collection authorization precedes storage access. Failed bundle reads have no
attachment header; genuine empty collections remain successful. Result lists and
exports exclude private recovery records and owner sessions. See the
[collection outage controls](../reports/analysis-collection-outage-20261011.md).
The three composite paths now read SQL records in one transaction: PostgreSQL
uses read-only repeatable read; SQLite uses a deferred WAL snapshot. Model/version,
job/result and exported security-event reads cannot mix concurrent commits.
Call these helpers outside an unowned existing transaction; otherwise they return
the unavailable error rather than inherit unverified isolation. Nested reads reuse
only this boundary's established snapshot on the same dynamic repository.
Contained nested query failures explicitly roll back with the original error,
including PostgreSQL's aborted-transaction state. JSON exports instead
capture each accessed memory store once and validate unique write generations
before returning. A conflict discards the read and retries at most three total
attempts; a missing store or sustained conflict returns the unavailable error.
In-context writes are refused, not replayed. Tokens distinguish process restarts
and ABA changes without persisting new snapshot files. Only database export
depends on the separate security-event store. This is a public-record projection,
not a full database or external-artifact backup. See the
[SQL export snapshot controls](../reports/analysis-export-snapshot-20261011.md) and
[JSON read consistency controls](../reports/analysis-memory-snapshot-20261011.md).

Independent project/model/version lists and details, model/version checkpoint
lookups and security-event history/JSON/CSV exports use the same opaque failure
response. Failed CSV reads return JSON errors, not successful CSV error text.
Checkpoint lookups retain `no-store`; genuine unknown, missing and empty records
keep their prior responses. SQL project/model details and checkpoint reconciliation
share one read snapshot per call; single memory-store reads remain atomic without
an extra whole-store capture. Version and security query errors propagate through
composite exports instead of becoming empty history. These are source service
guarantees, not one snapshot across separate HTTP requests or new persistence for
the volatile JSON library. See the
[history read controls](../reports/history-read-reliability-20261011.md).

Workbench security history rejects malformed successful responses before changing
records. A same-filter read failure retains validated history and shows unavailable
feedback; a changed filter clears old-scope records and invalidates pending requests
before paint. Loading and unavailable reads do not present empty-history or empty
facet claims. Only the latest scoped read may publish records or clear warnings;
explicit refresh is read-only, without automatic retries or computation replay.
The [client recovery controls](../reports/workbench-security-history-recovery-20261011.md)
use real Chromium with isolated mocked services, not installed-WebView acceptance.

Workbench result history also validates complete envelopes, unique nonblank job
identities, object results and optional timestamps before publication. Invalid
success and read failures cannot erase verified records or selection, masquerade
as empty history, or silently discard unsaved result drafts during recovery.
Only the newest read can update the result list, loading state or `results`
recovery issue; unrelated backend warnings remain intact. Explicit Results refresh,
runtime Retry All and PWDT read recovery never replay computations or record writes.
Confirmed record save/delete remains separate from an unavailable follow-up read;
a confirmed deletion is removed locally. The result validator checks envelope
structure, not solver accuracy, result provenance or authorization. See the
[result recovery controls](../reports/workbench-result-history-recovery-20261011.md).

### Direct mesh GUI

Direct mesh routes can now be disabled or token-protected:

- `KYUUBIKI_DIRECT_MESH_ENABLED=false`
- `KYUUBIKI_DIRECT_MESH_TOKEN=<token>`
- `KYUUBIKI_DIRECT_MESH_ENDPOINTS=host:port,...`
- `KYUUBIKI_DIRECT_MESH_ALLOW_REQUEST_ENDPOINTS=true|false`

This is important because direct mesh routes bypass Phoenix job persistence and
talk straight to solver agents.

Endpoint policy:

- `KYUUBIKI_DIRECT_MESH_ENABLED` omitted
  direct mesh is enabled by default only in `local` deployment mode; `cloud`
  and `distributed` deployments must opt in explicitly with
  `KYUUBIKI_DIRECT_MESH_ENABLED=true`
- request-defined direct-mesh endpoints are denied by default in every
  deployment mode
- `cloud` or `distributed` deployment
  request-defined endpoints are denied by default; direct mesh requests must use
  the environment-configured endpoint list unless
  `KYUUBIKI_DIRECT_MESH_ALLOW_REQUEST_ENDPOINTS=true`
- `local` deployment
  use `KYUUBIKI_DIRECT_MESH_ENDPOINTS` for the default safe path, and only turn
  on `KYUUBIKI_DIRECT_MESH_ALLOW_REQUEST_ENDPOINTS=true` when you explicitly
  want operator-supplied endpoints
- endpoint syntax
  only concrete `host:port` targets are accepted; schemes, paths, wildcard
  hosts, and oversized endpoint lists are rejected before RPC dispatch
- direct-mesh GUI result cache
  cached solve results now use a bounded in-process retention window and chunk
  reads are capped so one browser session cannot grow server memory without limit

### Deploy server

The lightweight deploy server is still intended for trusted local or LAN use,
but it now supports a simple read-protection gate:

- `KYUUBIKI_DEPLOY_SERVER_TOKEN=<token>`
- `Authorization: Bearer <token>`
- `x-kyuubiki-token: <token>`

Behavior:

- token omitted
  deploy metadata and artifacts stay readable on the bound interface
- token configured
  every non-health route on the deploy server requires the configured token
- health routes
  `/health` and `/api/health` remain unauthenticated for probes and local
  supervision

### Frontend operator settings

The workbench can now carry optional operator tokens entered through operator
settings:

- control-plane token
- cluster token
- direct-mesh token

They are now held in per-page in-memory session state, while non-sensitive UI
preferences remain in local storage. Legacy local-storage and session-storage
tokens are scrubbed on load after a one-time in-memory migration path so the
current page can keep working without persisting secrets back into browser
storage.

The in-memory token store lives in
`apps/frontend/src/lib/workbench/workbench-secrets.ts`. The frontend API core
may read that lightweight store to attach governed auth headers, but it must
not depend on the broader Workbench helper, model, or project-export modules
just to send a backend request.

The desktop installer follows the same direction for deployment secrets:

- `.env.local` values such as `DATABASE_URL`, `KYUUBIKI_API_TOKEN`,
  `KYUUBIKI_CLUSTER_API_TOKEN`, and `KYUUBIKI_DIRECT_MESH_TOKEN` are no longer
  returned to the Tauri renderer as plaintext during env reload
- the installer UI only receives `configured / not configured` state for those
  fields
- saving the env keeps the existing secret when the operator leaves a sensitive
  input blank intentionally
- certificate private keys default to the Kyuubiki credential sandbox instead
  of `config/` or system-global SSH folders
- certificate storage roots outside `.kyuubiki/credentials` are rejected by the
  installer policy validator
- certificate inventory now defaults to
  `.kyuubiki/credentials/installer/certificates/inventory.json`; the legacy
  `config/installer-certificates.json` path is ignored by git and read only as
  a compatibility fallback

Assistant-planned actions and WASM Python scripted actions now share the same
high-risk confirmation gate inside the workbench action executor. Destructive
or sensitive actions such as project/model deletion, job cancellation, and
database or project export require an explicit operator confirmation even when
triggered through the assistant or the scripting bridge.

The workbench also keeps a session-scoped security audit trail for these
high-risk automation actions so operators can see whether they were prompted,
cancelled, completed, or failed during the current browser session.

When the control plane is reachable, these high-risk action events are also
posted into the orchestrator's append-only security event stream and included
in database exports under `security_events`.

For analysis-oriented workflows, Kyuubiki now also exposes a dedicated
`GET /api/v1/export/security-events` endpoint that returns:

- export timestamp
- normalized export schema metadata
- applied filter echo
- compact source/risk/status summary counts
- the filtered event list itself

There is also a companion `GET /api/v1/export/security-events.csv` endpoint for
flat spreadsheet and notebook workflows. It exports a stable row shape with
top-level event fields plus `study_kind`, `project_id`, and `model_version_id`
lifted out of event context.

The persisted security-event stream now supports filtered reads by:

- `source`
- `risk`
- `status`
- `action`
- `study_kind`
- `project_id`
- `model_version_id`
- `occurred_after`
- `occurred_before`

The runtime workbench panel consumes these filters to provide:

- time-window views such as last hour, day, week, or month
- compact event aggregates by risk and status
- lightweight study, project, and model-version facets for operator review
- simple trend buckets and source-by-status summaries for quick operator triage

Current security-event sources now include:

- `assistant`
  Workbench assistant-planned actions
- `script`
  Workbench scripting and WASM Python automation actions
- `hub-assistant`
  Hub desktop assistant actions, including prompted/confirmed/cancelled/completed
  and best-effort control-plane mirroring state

Attached as:

- `x-kyuubiki-token` to `/api/v1` and `/api/health`
- `x-kyuubiki-token` to `/api/direct-mesh/*`

The installer GUI can also write these environment variables into `.env.local`
for deployment setup.

## Operational recommendations

### Local workstation

- prefer `sqlite`
- keep direct mesh enabled only when needed
- do not expose the frontend or orchestrator to untrusted networks

### Central control plane

- use `postgres`
- set `KYUUBIKI_API_TOKEN`
- leave read protection enabled for `cloud` and `distributed` deployments unless
  you have a deliberate reverse-proxy or network-isolation reason not to
- set `KYUUBIKI_CLUSTER_API_TOKEN` for remote node registration instead of reusing the main write token
- use `KYUUBIKI_CLUSTER_ALLOWED_AGENT_IDS` and `KYUUBIKI_CLUSTER_ALLOWED_CLUSTER_IDS` when you want a low-overhead membership gate without introducing certificates yet
- turn on `KYUUBIKI_CLUSTER_REQUIRE_FINGERPRINT=true` when you want a low-friction binding between an agent ID and a specific node identity without going all the way to PKI
- keep the cluster timestamp window short unless your deployment has unusual clock skew
- disable direct mesh unless explicitly required
- place the orchestrator behind TLS termination or a trusted reverse proxy

### Distributed or LAN mesh

- treat Rust solver agents as privileged compute nodes
- use trusted subnets or VPN only
- do not expose solver RPC directly to the public internet
- prefer control-plane mediation unless direct mesh is explicitly needed

### Deploy server

The deploy/update server is intentionally treated as a metadata and release
artifact surface, not a general workspace file browser.

Current safety defaults:

- loopback-only binding unless an operator explicitly changes the bind host
- `/api/v1/deploy/agents/local` serves the checked-in example manifest rather
  than any machine-local untracked deployment file
- `/artifacts/*` now defaults to the staged `dist/` tree instead of the whole
  repository workspace
- `/api/v1/server/config` no longer returns absolute local filesystem paths

## Current gaps

These areas are not yet finished security features:

- no built-in TLS for solver RPC
- no multi-user authn/authz model
- no signed cluster membership yet
- no per-project permissions
- no audit log retention policy yet

For now, think of the current token support as a deployment guardrail, not a
complete security architecture.

## Security-Sensitive Modules

Use this section when a change touches behavior, dependencies, request shapes,
or deployment defaults in sensitive areas.

Sensitivity levels:

- `critical`
  A bug can expose credentials, run remote commands, bypass authorization, or
  allow untrusted compute/network access.
- `high`
  A bug can expose persisted user data, corrupt project history, expand network
  reachability, or make unsafe automation easier.
- `moderate`
  A bug is less likely to be directly exploitable, but can weaken auditability,
  resource control, or operational safety.

### Critical modules

| Path | Why it is sensitive | Review focus |
| --- | --- | --- |
| `apps/web/lib/kyuubiki_web/security.ex` | Central token, cluster identity, fingerprint, allowlist, and timestamp authorization helpers. | Never weaken token comparison, identity header matching, allowlist behavior, or replay-window checks without an explicit migration note. |
| `apps/web/lib/kyuubiki_web/router.ex` | Public HTTP route boundary for jobs, results, projects, agent registry, and database export. | Every mutating route must use `with_auth(conn, :write, ...)`; cluster routes must use `:cluster`; sensitive reads must be deliberately classified. |
| `apps/web/config/config.exs` | Runtime source of API tokens, cluster tokens, database URLs, storage backend, agent discovery, and security toggles. | Avoid logging secrets; treat default open local mode as development-only; keep deployment defaults explicit. |
| `workers/rust/crates/desktop-runtime/src/direct_mesh_gateway.rs` | Token gate, endpoint allowlist, and bounded result cache for browser-facing direct-mesh routes. | Keep hosted deployments opt-in, compare tokens without early exit, and reject request-defined endpoints unless explicitly enabled. |
| `workers/rust/crates/desktop-runtime/src/direct_mesh_rpc.rs` | Native TCP bridge to solver agents selected by the runtime gateway. | Endpoint validation, connect/read timeouts, request ID matching, RPC method allowlists, and frame-size bounds. |
| `workers/rust/crates/desktop-runtime/src/frontend_http.rs` | Installed static asset and local HTTP request boundary. | Path traversal, body/header limits, MIME safety, no directory listing, and loopback-only serving. |
| `apps/installer-gui/src-tauri/src/main.rs` | Tauri commands can write env files, run builds, and execute remote SSH bootstrap/agent commands. | Shell escaping, SSH target validation, command construction, secret handling, and capability scope. |
| `scripts/kyuubiki` | Operator entry point that starts services, exports DB snapshots, and uses shell `eval` for runtime env setup. | Shell quoting, env construction, token propagation, DB export destination, and local-only assumptions. |
| `workers/rust/crates/cli/src/main.rs` | Headless solver agent server and remote registration/heartbeat client. | RPC listener exposure, cluster token headers, fingerprint propagation, cancellation, and progress heartbeat behavior. |

### High-sensitivity modules

| Path | Why it is sensitive | Review focus |
| --- | --- | --- |
| `apps/web/lib/kyuubiki_web/playground/agent_registry.ex` | Stores and updates remote agent identity, endpoint, health, cluster metadata, and fingerprint. | Registration validation, stale-agent behavior, fingerprint persistence, and endpoint trust. |
| `apps/web/lib/kyuubiki_web/playground/agent_pool.ex` | Chooses solver agents from static config, manifests, and registry state. | Manifest parsing, failover behavior, remote endpoint trust, and deployment-mode separation. |
| `apps/web/lib/kyuubiki_web/playground/agent_client.ex` | Orchestrator TCP client to Rust solver agents. | Timeouts, frame parsing, error propagation, and network boundary assumptions. |
| `apps/web/lib/kyuubiki_web/storage/**` | SQLite/Postgres repos, schema setup, and persistence records for jobs, results, projects, and model versions. | Migration safety, data export scope, result payload size, and accidental sensitive-data logging. |
| `apps/web/lib/kyuubiki_web/jobs/**` and `apps/web/lib/kyuubiki_web/results/**` | Job/result persistence and watchdog-driven lifecycle state. | Cancellation semantics, stale job handling, result chunk boundaries, and operator edits. |
| `apps/web/lib/kyuubiki_web/orchestra/lease_*.ex` and `workflow_recovery_ownership.ex` | Elects one active Orchestra and fences shared-store recovery writes. | Atomic takeover, database-time expiry, instance-ID uniqueness, query timeouts, stale-token rejection, and fail-closed runner shutdown. |
| `apps/frontend/src/lib/workbench/workbench-secrets.ts` | Per-page in-memory operator secrets for control-plane, cluster, direct-mesh, and assistant tokens. | In-memory secret lifetime, legacy storage scrubbing, token redaction, export boundaries, and accidental serialization of secrets. |
| `apps/frontend/src/lib/workbench/helpers.ts` | Workbench settings bridge for non-sensitive UI preferences and one-time migration from legacy persisted secret fields. | Do not reintroduce token persistence; keep settings serialization scrubbed and compatible with `workbench-secrets.ts`. |
| `apps/frontend/src/components/workbench/system/workbench-system-config-card.tsx` | UI surface for entering operator tokens and exporting database snapshots. | Password field behavior, copy/export affordances, and avoiding accidental display of token values. |
| `apps/frontend/src/lib/api/index.ts` | Frontend API client attaches operator tokens to orchestrator and direct-mesh requests. | Header construction, in-memory secret lookup, token scope separation, and error handling without leaking secrets. |
| `apps/frontend/src/lib/api/core.ts` | Thin frontend HTTP transport shared by GUI calls, tests, and future adapter layers. | Keep backend target resolution explicit, avoid Workbench UI/module imports, preserve timeout/error normalization, and do not log tokens. |
| `apps/frontend/src/lib/api/backend-target.ts` | GUI-to-backend target resolver for same-origin, environment, persisted, and query-selected control-plane targets. | Only allow http(s), avoid secret-bearing fragments, keep source visibility, and prevent hidden backend retargeting behavior. |
| `apps/frontend/src/lib/assistant/openai-compatible.ts` | Optional LLM integration receives workbench context and returns executable action plans. | Prompt data minimization, API key storage, action validation, and tool-result redaction. |
| `apps/frontend/src/lib/scripting/workbench-script-runtime.ts` | Scriptable workbench actions include project/model CRUD and runtime operations. | Action allowlist, destructive actions, confirmation strategy, and future WASM Python sandboxing. |
| `apps/frontend/src/components/workbench/workbench.tsx` | Central workbench action executor is shared by manual UI actions, assistant plans, and WASM Python bridge calls. | Keep the high-risk confirmation gate and session audit logging centralized; do not add bypass paths for destructive/export actions. |
| `apps/frontend/src/lib/workbench/security-audit.ts` | Session-scoped audit trail for high-risk assistant and scripting actions. | Keep storage session-bounded, avoid secret leakage in notes, and preserve event ordering for prompt/cancel/complete/fail states. |
| `apps/hub-gui/ui/app.js` | Hub desktop assistant can call local desktop actions, mirror security events to the control plane, and store assistant audit state in the current session. | Keep model output rendering text-only, preserve endpoint restrictions, classify high-risk actions before execution, and never let control-plane sync failures bypass local audit or confirmation. |
| `apps/web/lib/kyuubiki_web/security_events/**` | Append-only control-plane event stream for high-risk automation actions. | Keep validation strict, preserve append-only semantics, and avoid storing secrets in event context or notes. |
| `apps/frontend/src/components/workbench/workbench-assistant-panel.tsx` and `apps/frontend/src/components/workbench/workbench-script-panel.tsx` | UI surfaces that expose executable automation actions to operators. | Show risk state clearly, avoid “silent execute” affordances, and keep action metadata aligned with runtime guardrails. |
| `apps/frontend/src/lib/models/model-import.ts` | Imports external model JSON into solver/project state. | Schema validation, size limits, numeric bounds, and safe evolution across model schema versions. |
| `apps/frontend/src/lib/projects/**` | Project bundle import/export. | Archive/file parsing, path traversal prevention, payload size, and result/data export scope. |
| `apps/frontend/src/lib/materials/material-library.ts` | External material library import. | CSV/JSON parsing, numeric bounds, duplicate IDs, and maliciously large files. |
| `kyuubiki-script-runner audit-dependencies` and checked JS/Rust/Hex lockfiles | Supply-chain gate for npm production dependencies, RustSec advisories, Hex retirements, and OSV Hex advisories. | Keep lane coverage, `--package-lock-only`, OSV cache freshness and lock binding, self-test behavior, and lockfile tracking aligned with shipped app/runtime surfaces. |
| `sdks/python/kyuubiki_sdk/auth.py`, `sdks/elixir/lib/kyuubiki_sdk/auth.ex`, `sdks/rust/src/auth.rs` | Token/header construction used by external automation and AI clients. | Header parity with control plane, token scoping, and clear examples that avoid hardcoding secrets. |
| `deploy/agents.*.json` and `schemas/agent-manifest.schema.json` | Static distributed-agent manifests. | Do not commit real hostnames/secrets; validate endpoint shape and intended deployment mode. |

### Moderate-sensitivity modules

| Path | Why it is sensitive | Review focus |
| --- | --- | --- |
| `docs/security.md` | Operator-facing security model and known gaps. | Keep it synchronized with actual route enforcement and deployment behavior. |
| `docs/packaging-and-deployment.md` | Deployment instructions can normalize unsafe defaults if stale. | Call out local-only defaults, token requirements, and direct mesh exposure clearly. |
| `workers/rust/crates/protocol/src/lib.rs` | Shared RPC frame model between orchestrator/frontend and Rust agents. | Backward compatibility, frame size assumptions, and error payload shape. |
| `tests/integration/*agent*` and `tests/integration/*direct-mesh*` | Tests encode expected auth and deployment behavior. | Keep smoke tests aligned with current guardrails, especially token-protected routes. |

### Security review notes

- Read routes in `apps/web/lib/kyuubiki_web/router.ex` are now wrapped with
  `with_auth(conn, :read, ...)`, and non-local deployments default to
  `protect_reads? = true` unless explicitly overridden. Keep new GET routes on
  the same path discipline.
- `GET /api/v1/export/database` returns a full database snapshot and is still a
  high-value read endpoint even after read-route protection. Treat changes
  there as sensitive and prefer additional network or proxy controls in real
  deployments.
- `GET /api/v1/export/security-events` is narrower than a full database export,
  but still exposes operator activity history and deployment context. Treat its
  schema, filtering, and auth behavior as security-sensitive.
- `GET /api/v1/export/security-events.csv` shares the same exposure boundary as
  the JSON security-event export. Keep the flattened column set stable and do
  not accidentally widen context leakage when adding new exported fields.
- Direct mesh is intentionally powerful: it bypasses Phoenix job persistence
  and opens TCP sockets from the Next.js server process to solver agents. Keep
  it disabled or token-protected outside trusted local/LAN environments. In
  non-local deployments, keep request-defined endpoints disabled unless you
  deliberately want operators to probe a broader agent surface.
- Remote deployment through the Tauri installer uses SSH and shell command
  construction. Treat all changes there as critical even when inputs appear to
  be operator-only.
- Installer remote deployment is no longer a free-form SSH pass-through:
  target host, workspace path, advertise host, and orchestrator URL are all
  shape-validated before any remote command runs, and desktop operators can
  enforce host/workspace allowlists through the installer-visible
  `config/installer-remote-policy.json` file or through
  `KYUUBIKI_INSTALLER_REMOTE_ALLOWED_HOSTS` and
  `KYUUBIKI_INSTALLER_REMOTE_ALLOWED_WORKSPACE_ROOTS`. When those environment
  variables are set, they override the file-backed allowlists for the active
  desktop session.
- Browser-resident operator secrets are now intentionally in-memory only during
  an active page session, not persisted browser settings. Do not reintroduce
  token serialization through project/model exports, assistant snapshots, or
  convenience caches.
- The API core is intentionally a thin transport module. Do not make it import
  Workbench UI helpers, model import/export, project bundles, or component
  state; that would couple backend access to the GUI graph and weaken headless
  parity.
- Assistant and script actions now depend on a centralized confirmation gate
  for high-risk operations. Keep new destructive or export-capable actions
  classified in the shared action catalog before exposing them to automation.
- Hub assistant actions now participate in the same broader security-event
  stream under `source = "hub-assistant"`. Keep that source stable so runtime
  analysis, exports, and external notebooks can distinguish desktop-assistant
  activity from Workbench assistant or script activity.

### Security change checklist

Before changing any critical or high-sensitivity module:

1. Identify whether the change affects local-only, central-control-plane, or
   headless peer-mesh deployment.
2. Verify token scope: control-plane token, cluster token, and direct-mesh
   token should not be silently interchangeable unless documented.
3. Check whether the route/action is read, write, cluster-management, remote
   command execution, or direct TCP access.
4. Add or update tests for auth success, missing-token failure, and
   wrong-token failure when the behavior is externally reachable.
5. Run `make audit-dependencies` when dependency manifests, lockfiles, desktop
   shells, SDK dependencies, or CI dependency-audit behavior changes.
6. Run `make fuzz-smoke` when workflow graph validation, protocol workflow
   structs, operator Task IR validation, RPC decode, artifact budgets, protocol
   decode, package manifest validation, update catalog parsing, remote artifact
   metadata, credential storage contracts, remote host trust metadata, or graph
   import/export behavior changes. Also run it when remote SSH fixture command
   metadata or remote deployment preflight metadata changes.
7. Keep `docs/security.md` synchronized with actual route enforcement and
   deployment behavior.
