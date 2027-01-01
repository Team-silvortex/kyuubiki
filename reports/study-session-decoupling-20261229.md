# Continuing one study without loading the whole stack

**29-30 December 2026 | Local development after daji 3.10.6.b** (`502e07af59023061d43935575283d61636cf3dbc`).
This is a working-tree comparison, not a version change or an installed-app qualification.

## What changed

- The Workbench [receipt rules](../apps/frontend/src/lib/workbench/study-session-receipt.ts)
  and Rust [value types](../sdks/rust/src/study_session.rs) do not own a connection.
  Transport, observation, workspace authority and UI disclosure have separate owners.
  A reader can reuse a snapshot only after checking the entire incoming history.
  A changed controller, reordered outcome, omitted row or different job must not
  become the user's next reviewed boundary.
- The [Orchestra map](../docs/current-architecture-map.md#workflow-recovery-ownership)
  separates the registered command address from the supervised callback module.
  The application still starts **one** process with the old name and child ID.
  Direct OTP child construction now uses `WorkflowRecoveryServer`; the route,
  receipt, persisted record and public SDK formats did not change.
- Reading a graph or checking a stored record no longer requires the native
  executor or recovery coordinator. A decoded execution is reused only within
  the current claim or park operation. The next operation verifies it again.
  A present but invalid checkpoint must be rejected, never treated as absent.
- The dispatch evidence owner now returns the original producer for one exact
  attempt. First verify the whole dispatch bucket, then check all five identity
  fields at the indexed attempt. A task ID alone is not sufficient.
- Dispatch files and cancellation intents share [identity rules](../apps/web/lib/kyuubiki_web/playground/agent_execution_identity.ex)
  without importing a live cancellation client, capacity gate or transport.
  A validated request keeps its fingerprint only for this operation. Delivery
  still rechecks the directory, including after observing the running task.
  The [compatibility test](../apps/web/test/kyuubiki_web/orchestra/workflow_cancellation_state_test.exs)
  uses fixed pre-split fingerprints for an original, absent and changed
  Agent session at the same address. Changing capacity is not a new identity.

## Regressions observed

**Delayed runner loss.** A synthetic exhausted job was still solving. The
[test](../apps/web/test/kyuubiki_web/orchestra/workflow_storage_outage_test.exs)
captures the real delayed notification in the test process. It changes only
the coordinator's local lease session, deliberately keeping the PID, job and
store fence. Before the fix, delivering the old notice failed the job with
`workflow_recovery_attempts_exhausted`. Now the old and unscoped notices
leave both stored snapshots unchanged; a fresh notice still blocks the
exhausted job. This isolates the authority change, not a two-host failover.

**Hidden history.** The browser fixture has 2,048 nodes and 2,046 receipts.
Initially a closed list had 2,046 mounted rows. A first fix removed those
rows but still left the open history mounted when its parent closed.
The [keyboard regression](../tests/integration/workbench-ui-checkpoint-documents.test.mjs)
now checks both levels: zero hidden rows, all rows in the chosen list on
reopen, stop 2,047 preserved, one service read and no submission. A collapsed
view does not discard a reviewed receipt or abandon the job.

**Dependencies.** The [Workbench import checks](../apps/frontend/test/workflow/workbench-layer-boundaries.test.mjs)
and [compiled Elixir call checks](../apps/web/test/kyuubiki_web/orchestra/workflow_dependency_boundaries_test.exs)
guard dependency direction. During the refactor, after the first pass on
receipt processing, `mix xref graph --format cycles` reported groups of
35, 17, 4, 2, 2, 2 files. After moving descriptions and record checks, the
largest two groups were 17 and 8; separating command handling, lease-local
timers and cancellation selection left 8, 4, 2, 2, 2. Moving endpoint identity
out of the live cancellation client removed the journal from the transport
group, leaving **4, 4, 2, 2, 2**. This is a staged comparison, not an
inferred file count for the release. The first pass's `--label compile` check
reported no compile-only cycles. One four-file group is database setup;
the other includes `AgentRpcTransport` referring to `AgentClient` as a
configuration key rather than calling it. Neither xref nor BEAM imports
cover every dynamic runtime call. The [follow-up](#storage-and-agent-reads)
below checks both groups.

**Compatibility with .b.** In a separate VM without application startup,
the snapshot validators from `502e07af` and the working tree agreed on
417 synthetic cases: 110 accepted, 14 over capacity, 293 invalid. The
matrix combined 60 request-count/endpoint-count batches, 210 endpoint
mutations (alone and following a valid request), 63 request mutations,
63 top-level mutations and 21 nonstandard inputs. Another 21 job ID cases
and both policy descriptions agreed. We compared attachment responses
excluding only the new intent ID and its derived checksum. For each nonempty
intent, both versions verified the other writer's **unaltered** record,
including the checksum. No live Agent or storage migration was involved.

## Cost of a read

Local microbenchmarks, not throughput guarantees. The same synthetic inputs
were used before and after each change; no test depends on a timing threshold.

[Workbench](../apps/frontend/test/benchmarks/workbench-study-session.bench.ts):
Node 24.6.0, macOS arm64, milliseconds per already-decoded observation.
Three processes per version, median of their medians, two warm-up batches,
nine measured batches per case. Half the nodes have receipts. The port
alternates distinct response objects. The pause adds one outcome to the
same starting snapshot. Transport, JSON parsing, waiting and DOM work are
outside the timing.

| Nodes | No change, before / after (ms) | New pause, before / after (ms) |
| ---: | ---: | ---: |
| 32 | 0.0448 / 0.0116 | 0.0459 / 0.0104 |
| 512 | 0.6047 / 0.0891 | 0.5997 / 0.0967 |
| 2,048 | 2.3141 / 0.3307 | 2.2874 / 0.3871 |

The three 2,048-node medians were 6.0992, 2.2481, 2.3141 versus 0.3300,
0.3403, 0.3307 for unchanged reads; 5.4350, 2.1808, 2.2874 versus 0.4250,
0.3871, 0.3807 for new pauses. The slow first baseline is included. Snapshot
reuse per process changed from 0/72 to 72/72 on identical reads and stayed
0/72 on changed reads. Validation still runs on every response.

[Rust SDK](../sdks/rust/src/study_session/tests.rs): local debug build,
2,048 nodes, pre-parsed data, three runs of nine batches of 64 checks.
Median progress validation fell from 132.18 to 96.76 microseconds and
result comparison from 1,076.17 to 499.69 microseconds. The SDK compares
segment prefixes without copying them and checks ordered result groups
in one traversal. This excludes HTTP and serialization.

[Orchestra](../apps/web/test/kyuubiki_web/study_session_test.exs): on the
nine-node reporting fixture the coordinator unpacked the execution five
times on dispatch and twice on park. It now unpacks once in each, both on
start and advance, under both supported encodings. The one session check
on dispatch and two on park remain. Counts exclude work done by the runner.

[Native checkpoint lookup](../apps/web/test/kyuubiki_web/orchestra/workflow_native_result_checkpoint_test.exs):
one synthetic record expanded to 512 attempts and 32 retained entries,
not 512 dispatched jobs. Three local medians of nine lookups were
19.339, 18.281, 18.854 ms before indexing and 10.678, 8.436, 9.019 ms
afterward. The test changes just the last dispatch identity, preserving
511 otherwise plausible alternatives. Verification, lookup and insertion
must all reject the inconsistent result.

[Cancellation snapshots](../apps/web/lib/kyuubiki_web/playground/agent_dispatch_cancellation.ex):
128 unique request IDs over 32 endpoints, same job and Agent session,
zero queued or reserved requests. One fingerprint per request replaces
two during validation and a third on attachment. In a test-mode VM without
application startup, nine batches of 20 operations after two warm-up batches
gave these per-operation medians in microseconds, three processes per version:

| Operation | Before | After |
| --- | --- | --- |
| `AgentDispatchCancellation.validate_snapshot/2` | 947.00, 1022.30, 1102.40 | 776.50, 669.35, 952.10 |
| `WorkflowCancellationIntent.attach/3` including verification | 3176.05, 3172.00, 3336.05 | 2575.85, 2352.85, 3266.85 |

These exclude disk writes, directory lookups, RPC and delivery. The samples
overlap for attachment; the exact savings will vary.

## Storage and Agent reads

The storage/Agent pass removed two more source cycles, leaving **4, 2, 2** and no
compile-only cycle. The four-file group keeps the existing `AgentClient`
configuration key. The two-file groups are the memory-store identity in
`FailureBoundary` and job/progress-event references. No proxy, configuration
rename or extra process was introduced to shrink that list.

- The [preview](../apps/web/lib/kyuubiki_web/storage/central_database.ex)
  reads the data revision and ledger name from `Storage`, not the migration
  executor. The [plan](../apps/web/lib/kyuubiki_web/storage/database_migrations.ex)
  reads one table inventory. One schema inspection counts managed tables,
  checks columns and foreign keys, and derives missing legacy job columns.
  A mutation runs its own inspection in its transaction and validates after
  DDL. No connection, inventory or previous success is cached across plans.
- [Registry reads](../apps/web/lib/kyuubiki_web/playground/agent_registry.ex)
  capture time and thresholds once. Admission and public rows share
  [heartbeat classification](../apps/web/lib/kyuubiki_web/playground/agent_session_state.ex).
  The summary visits agents in ID order and counts the stale flags of the
  leases it actually returns. The next call sees new thresholds.
- [Limits](../apps/web/lib/kyuubiki_web/playground/agent_rpc_limits.ex)
  share the remaining capacity deadline between queue and probe. That is
  neither the execution timeout nor a grant to send. A local reservation
  write failure remains [dispatch-owned](../apps/web/lib/kyuubiki_web/playground/agent_task_dispatch.ex):
  one unconfirmed journal entry, no task sent to either loopback peer, no
  peer health penalty and no automatic replay.

**Comparison with `502e07af`.** An isolated test VM compared the working-tree
answers with the old source on the same synthetic inputs:

- SQLite and PostgreSQL column contracts and migration checksums matched at
  revisions 1 through 4. Preview and reader plans matched. Only SQLite was
  executed in this old/new comparison. All 16 subsets of the four legacy
  job columns, four ledger prefixes and four rejected mutations agreed,
  including retained sample data and diagnostics. The rejected changes
  were an unknown managed table,
  an extra column, a missing scripts table and a gap in migration history.
- Registry callbacks were compared for 0 through 18 agents, three heartbeat
  age patterns, three lease age patterns and three lease subsets. That is
  513 inputs per view (not 513 different topologies), four views including
  active endpoints. Ordered results matched except for elapsed `age_ms`,
  checked in fresh/old bands. A separate [deterministic test](../apps/web/test/kyuubiki_web/playground/agent_registry_test.exs)
  checks exact ages on the threshold and one millisecond later.

**Cost of one read.** Run the [metadata benchmark](../scripts/orchestra-metadata-benchmark.exs)
from `apps/web` with `MIX_ENV=test mix run --no-start ../../scripts/orchestra-metadata-benchmark.exs`.
It uses synthetic registry state and in-memory SQLite. The standalone command
times the checked-out code. For the comparison below each fresh VM loaded the
baseline modules under separate names and timed the two implementations in
order B1, C1, C2, B2, B3, C3. Each number is the median per read across nine
timed groups after two warm-up groups. The slash separates two VM runs.

| Local read, microseconds | .b (run 1 / run 2) | Working tree (run 1 / run 2) |
| --- | ---: | ---: |
| 32 Agent records | 258.93, 245.07, 263.83 / 152.93, 151.73, 218.8 | 114.87, 66.7, 68.43 / 56.93, 56.83, 97.57 |
| 512 Agent records | 5391.4, 6915.8, 5207.4 / 2792, 2657.6, 6386.6 | 1928.4, 1359.4, 1405.2 / 942.8, 924.6, 1779 |
| Empty database | 1995.14, 855.71, 1780.14 / 450.14, 401.71, 1060.86 | 52.14, 38.29, 72.14 / 14.29, 7.86, 63.29 |
| Current v4 | 23997.2, 25323, 20811.6 / 8718.6, 8076.8, 46033.6 | 2146.2, 2602.6, 2771 / 1005.6, 1166.2, 3694.4 |
| Current v4 + 64 unrelated tables | 88850.5, 71746.5, 94043.5 / 33049, 74718, 88568.5 | 2481, 7875.5, 6319 / 1078.5, 1138, 2725.5 |

Machine load varied markedly. The repeatable change is the amount of work:
the [call-count test](../apps/web/test/kyuubiki_web/storage/database_migrations_test.exs)
on current v4 and v4 plus 64 unrelated tables saw two inventory reads and
35 / 99 baseline recipe constructions before, one inventory read and at
most two constructions in both cases now. An empty inventory skips schema
parsing, but even a lone unrelated view still fails closed. These are not
SQL execution counts, network timings or end-to-end speedups.

**A test that failed.** In the first complete Web run, the oversized probe
and its healthy fallback both timed out under the fixture's shared 80 ms
setting. Repeating the original seven cases in isolation did not reproduce
the timing failure. The old oversized reply also lacked a required field:
it would have been rejected even with no size cap. The
[fixture](../apps/web/test/kyuubiki_web/playground/agent_connection_preflight_test.exs)
now proves the oversized descriptor is valid, uses 80 ms only for intentional
timeouts, and checks the failure class and the requests to both candidates.
No product deadline changed.

## Job lifecycle and dispatch

The next pass removed the two-way job/progress reference. The two remaining
source groups have **4 and 2 files**; the compile-only graph has **no cycles**.
Keep the Agent configuration key and memory-store failure identity. Neither
requires an extra process or a forwarding API just to reduce the xref count.

- [Job phases](../apps/web/lib/kyuubiki_web/jobs/lifecycle.ex) own the stage order,
  not placement. A 20-second-old queued job inside its budget was counted
  as stalled even though the watchdog left it alone. The regression uses
  distinct limits: 60 seconds queued, 10 executing, five without progress.
  [The snapshot and the scan](../apps/web/lib/kyuubiki_web/jobs/watchdog.ex)
  now share the same queue, execution and stall predicates. A paused handoff
  is open but not active. Agent progress cannot replace a final result receipt.
  The [contract test](../apps/web/test/kyuubiki_web/jobs/job_test.exs)
  compares both atom and wire forms with the nine durable states and eight
  public stages. An ordinary event cannot pause a job by setting a marker.
- [Dispatch admission](../apps/web/lib/kyuubiki_web/orchestra/workflow_recovery_dispatch_guard.ex)
  checks a replay separately from an explicit advance. Consuming a retry
  timer and finding a live runner must not turn a finalizer back into an
  executor. A retained completion is for publication only; invalid evidence
  blocks recovery and is retained for diagnosis.
- [Recovery](../apps/web/lib/kyuubiki_web/orchestra/workflow_job_reader.ex)
  reads the active job and its runtime once under lease. After that read
  transaction closes, the server verifies the checkpoint and starts no
  execution until a conditional claim succeeds. The job **and** runtime
  must still match. This applies to refusals, legacy failures and terminal
  reconciliation too. After a stale job write, a terminal row counts as
  independently settled only when both job ID and creation time match.
  Deletion or reuse of the ID with another creation time is not completion.
  This identity check classifies a scan outcome, never authorizes a write.
- A lost runner notification used to leave an otherwise eligible job
  waiting when an operator updated only its message. If no claim committed,
  recovery can check admission once more on the same work. Only the message
  and update time may differ; the message must actually have changed. The
  second write still compares the original runtime. This is not another
  execution attempt or a general retry on ambiguous outcomes.
- [Standalone Agent routing](../apps/web/lib/kyuubiki_web/playground/agent_task_routing.ex)
  no longer drops a checkpoint requirement and falls back to the IR default.
  With two **controlled loopback endpoints**, a disconnect without the
  requested proof left one unknown attempt and no second dispatch. Under
  the idempotent default or verified checkpoint policy, the permitted
  second attempt got its own ID and receipt without rewriting the first
  attempt as a success. An uncertain managed dispatch is still not replayed.
- [Job summaries](../apps/web/lib/kyuubiki_web/analysis_job_records.ex)
  query result presence, not payloads. With 12 synthetic jobs and six
  stored results, the HTTP list test observed **13 SQL queries before,
  1 after** on SQLite. PostgreSQL also returned all 12 with one query.
  A note edit or late cancel no longer reports a stored result as missing.
  Status-only polling still omits result presence. The scheduler reads
  jobs only. These are query counts, not a throughput claim.

The [paired-write cases](../apps/web/test/kyuubiki_web/orchestra/workflow_completion_reconciliation_test.exs)
pause after the read transaction, then change the record before the claim.
The two-node input/output control and the note-only race finish at precisely
one new generation and attempt. Reassigning the project, advancing progress,
recreating the job or inserting a pending result prevents the stale claim.
The [initial request cases](../apps/web/test/kyuubiki_web/orchestra/workflow_dispatch_reconciliation_test.exs)
also cover a change in project after reading the runtime. Database probes
exercise SQLite and PostgreSQL; SQLite triggers and the JSON persistence
faults are specific to their respective backends.

Local reruns for this pass are listed separately from the earlier storage
and RPC baseline. The counts overlap; skipped tests are not passes.

| Scope | Passed | Skipped | Failed |
| --- | ---: | ---: | ---: |
| Full Web suite, SQLite, seed 0 | 4,295 | 83 | 0 |
| Full Web suite, SQLite, seed 3911, including the new status contract test | 4,296 | 83 | 0 |
| SQLite lifecycle and recovery, seed 191, explicit queue and execution limits | 472 | 6 | 0 |
| Temporary PostgreSQL 18.3, same scope plus database and typed workflow suites | 479 | 15 | 0 |
| Memory default with JSON persistence, recovery and Agent suites | 605 | 119 | 0 |

The PostgreSQL run used seed 0. The memory run also used seed 0;
some fixtures select their own backend. The three targeted runs and the
second full run use the explicit watchdog budgets. The additional test in
the second full run compares both status schemas without using a database.
Both native recovery suites and the browser handoff below were also
repeated against the lifecycle changes.

With seed 3911 and two repeats, SQLite ran **230 passed, 3 skipped**
per run for process exit, finalizer, registry, lease and reconciliation;
JSON ran **46 passed** per run for finalizer and registry. No run failed.
The [long workflow check](../config/architecture/orchestra-long-workflow-takeover-operational-qualification.json)
now checks that the observed job reaches the conditional write, not just
the job ID. Its 18 operational checks are unchanged. The local self-test
and verification of the retained report do not constitute a new remote run.

## Plan, dispatch and handoff (30 December)

The [preflight](../apps/web/lib/kyuubiki_web/workflow_graph_preflight.ex)
builds the indexes while checking the graph. A synchronous Engine call
passes that same local plan to the runner. An asynchronous claim or restart
still validates its own graph and inputs. Nothing new goes into a receipt,
the database or the SDK.

The [scheduler](../apps/web/lib/kyuubiki_web/workflow_graph_scheduler.ex)
walks declaration order, a FIFO of outstanding nodes, or parallel waves.
The [runner](../apps/web/lib/kyuubiki_web/workflow_graph_runner.ex) applies
one ready node, skip or drained batch. The [checkpoint reader](../apps/web/lib/kyuubiki_web/workflow_graph_checkpoint.ex)
instead consumes the recorded node outcomes. It compares the exact wire
cursor, order, loop count and batch accounting, then continues from the
position it just computed. No prior operator is invoked by that check.
Timing observations are not recomputed. Graph and input identity still
depend on the enclosing study session and execution envelope.

Two issues were reproduced with deliberately inconsistent private checkpoints
at the **runner** boundary. An in-range cursor could disagree with the work
already done. A saved parallel limit could also widen a later mapped dispatch.
These were not demonstrations that a client could change a sealed session.
The [ordered and wave tests](../apps/web/test/kyuubiki_web/workflow_parallel_solves_test.exs)
and [mapped case tests](../apps/web/test/kyuubiki_web/workflow_case_map_test.exs)
also reject partial batches, missing or premature case statistics and altered
receipt order. During refactoring, a new test caught a terminal batch being
parked when it had already completed the graph. Both initial and resumed
segments now finish in that case. The [compiled dependency check](../apps/web/test/kyuubiki_web/orchestra/workflow_dependency_boundaries_test.exs)
caught a separate link from template validation to worker dispatch. Case
expansion now receives the batch callback from the runner.

Local differential check against `502e07af`: the previous graph modules
were compiled under separate names in the same VM. These were deterministic
callbacks, **not** remote Agent runs.

- Input, two siblings, a preferred/fallback join and output: all 120 node
  permutations, limits 1 and 2, with neither, the preferred, or both siblings
  failing under skip policy. Each of the 720 cases paused at requested
  positions 1 through 4 in both old-to-new and new-to-old directions.
  All 5,760 continuations matched uninterrupted ordered outcomes, artifacts,
  lineage, loop passes, batch counts and the multiset of callback IDs and
  input bindings.
- Ending at the siblings instead: six permutations, limits 2 through 8 and
  the same three outcomes. All 504 checks across 126 cases finished the
  terminal batch, either directly or via the other reader. This is a local
  compatibility comparison, not an all-version support commitment.
- Mapped cases, limits 1 through 8 and 1, 2, 3, 4, 7, 8, 9, 31 and 32 cases:
  144 round trips paused before and after expansion and switched readers
  twice. The 1,552 synthetic child calls matched the expected identities
  and bindings. In a separate nine-case negative control, adding saved
  statistics with limit 8 to a limit-1 checkpoint gave the previous runner
  a batch of eight. The new reader returned `invalid_study_checkpoint`
  before the first callback.

The existing [large-graph fixture](../apps/web/test/support/workflow_large_graph_benchmark.exs)
returned HTTP 200, every node completed and zero skipped at 101, 197, 261,
389, 517, 1,024 and 2,048 nodes. This route uses a **fake Agent**. Separately,
128 outputs with 32 ports each, fed by 1, 8 or 32 sources, used 4,096 edges.
All six combinations at limits 1 and 8 matched across both handoff directions,
including artifacts and lineage. Preflight rejected 2,049 nodes and 4,097
edges. The two-port regression checks that two edges release one waiting
node without losing either value.

On the final production changes, seed 1706 ran 4,302 Web tests with 83
skipped, zero failures (SQLite). The focused rerun, seed 230, passed 126
tests including the additional two-port case. With the memory default,
the same 126 tests passed three times at seed 191. Some fixtures explicitly
select their own backend. These sets overlap. The compile-only dependency
graph remains acyclic; the two previously noted source groups do not
include any of the graph modules.

The [local handoff](#local-handoff) was repeated on these changes, as were
all five non-PostgreSQL native restart and task identity tests (5 passed,
0 failed). The separate PostgreSQL evidence below is from the earlier
storage and lifecycle work, not a new run of the scheduler changes.

### Cost of dispatch and verification

One input and 1,000 `transform.first_available` nodes with an identity
callback, compact runner response, 30 alternating pairs after warm-up.
Forward and reverse are chains; wide uses one source, reverse declaration
order and either serial or four-slot waves. Engine uses its normal synchronous
response policy. The restart sample uses the old checkpoint after 950
receipts, including JSON decoding and finishing the other 51 nodes.

| Path | Baseline median (ms) | Working tree (ms) | Median process reductions, change |
| --- | ---: | ---: | ---: |
| Forward, synchronous Engine | 47.05 | 30.03 | -20.7% |
| Forward, runner | 29.46 | 27.27 | -8.4% |
| Reverse, runner | 34.84 | 31.58 | -15.9% |
| Wide, runner | 38.85 | 34.85 | -13.1% |
| Wide waves, runner | 36.56 | 34.15 | -9.9% |
| Resume forward | 26.38 | 26.01 | +0.3% |
| Resume reverse | 26.86 | 26.39 | +9.6% |
| Resume wide | 29.51 | 28.15 | +6.5% |
| Resume wide waves | 32.15 | 32.93 | -0.7% |

The synchronous entry no longer validates and indexes the graph twice.
Late resume has an extra correctness check. A preliminary wide-wave run
took 43.75 ms versus 32.00 ms before reuse of the verified terminal sets
and position. The final measurement is close, not proof of a general resume
speedup. Wall time varied across runs; reductions are BEAM process work,
not wall time, Agent throughput or a publication gate.

## Operator descriptions, compilation and dispatch (30 December)

The baseline here is the **working tree after** the scheduler changes, not
a clean release. This checks extension by an existing ABI; there is no new
plugin framework, implicit package installation or global graph registration.

- [Catalog contract](../apps/web/test/kyuubiki_web/workflow_template_operator_coverage_test.exs):
  all 143 distinct IDs (49 solver, 70 transform, 14 extract, six workflow
  bridge, four export) matched single lookup, task compilation with empty
  input and graph-reference identity. The ordered catalog and compiled tasks
  had the same canonical hashes before and after. Empty input is a compiler
  probe, **not** an execution test. In a graph of the 12 native nodes the
  generated fetch plan fell from 12 entries to zero in both graph and runtime
  manifest; required IDs remain. Authored plan overrides were not rewritten.
- [External descriptor](../workers/rust/crates/cli/tests/support/headless_typed_task_identity.rs):
  the template ID was absent from the engine registry and Web lookup returned
  404. Elixir authored a typed task, the Rust SDK checked it, and a real
  local Orchestra and Agent executed the template dynamic library. Input
  `[2,4,8]` returned count 3 and sum 14 with the prepared digest and bound
  fetch origin. The loopback fixture recorded one resolve, one manifest
  and one library request. Preparation and two resealed conflicts (changed
  version or changed binary pin) made none. An enabled project task could
  be inspected but not submitted to the pool, singly or in a batch.
- [Project package](../workers/rust/crates/cli/tests/operator_q9_live.rs):
  the real Q9 manifest includes a solver and a bridge. Preparing before
  enabling the pin failed. With the pin enabled, the 2 x 2 case passed the
  bridge output to the solver without editing either generated task. Both
  receipts matched their task digest, operator ID and verified library hash.
  The separate eight-case chain test uses direct tasks, not the bounded
  project-prepare input path. No numerical limits changed.
- [Routing](../apps/web/test/kyuubiki_web/api/agent_native_task_api_test.exs):
  a captured generic request could reach the test peer when the dedicated
  client refused the same project binding. Both now refuse before network
  dispatch or journal reservation. The raw caller cannot erase the task's
  capability or placement requirements. This uses a test peer, not an
  assertion about remote fleet configuration.
- [Task receipt checks](../apps/web/test/kyuubiki_web/orchestra/packaged_solver_task_test.exs):
  wrong task version and empty ID used to pass; malformed operator, execution,
  ABI, entrypoint and routing objects raised exceptions. All eight malformed
  variants, including a wrong program version, now return explicit errors.
  Three additional malformed binding fields (reference or version) were
  rejected even after resealing. Missing, null and empty versions without
  a pin still admit the legacy native transform.
- **Namespace**: a versioned third-party solver passed SDK and HTTP prepare;
  all 52 solver methods in the default Rust Agent descriptor were rejected
  as package aliases. Web also checks the unadvertised P-delta path and
  the alternate Stokes names. None of this expands the Agent RPC allowlist.
- **False positive removed**: a former Elixir diagnostic fixture asserted
  a central package version of `test-v2` but expected a same-ID native
  result. With binding enforced it yielded no result on a detached host.
  This remains a negative control. The positive cases compile from the
  native catalog and require executed receipts and matching result values.

The [SDK binding guide](../docs/operator-sdk.md#semantic-kind-versus-execution-abi)
includes a reproduction command. These local cases do not certify all
solver inputs, arbitrary packages, cross-host deployment or store publication.

### Operator boundary regression

The SQLite Web suite (seed 3911, warnings as errors) reported 4,404 tests,
83 skipped and no failures. The source dependency groups stayed at four
and two files; the compile-only graph still had no cycles.

Rust library passes: engine 716 plus the separately run dynamic-template
test, Headless SDK 535, Operator SDK 38, protocol 154. The CLI binary suite
passed 458 with 15 ignored. An earlier concurrent run hit the Headless SDK
ack-loss fixture's bounded accept timeout. The unchanged suite passed in
isolation; this does not establish that the timing issue was fixed.

### Local preparation cost

Same-process comparison in the test BEAM, nine alternating pairs, garbage
collection before timing, medians per batch. Both sides had to return
identical descriptors or summaries, not just the same count.

| Probe | Reference ms | Current ms | Reference reductions | Current reductions |
| --- | ---: | ---: | ---: | ---: |
| Look up each of 143 IDs once | 732.554 | 4.142 | 16,267,477 | 175,020 |
| Prepare ten fixed15-v1 tasks, 40,040 bytes each | 73.311 | 37.696 | 2,871,681 | 1,440,424 |
| Prepare ten typed-v2 tasks, 40,046 bytes each | 55.344 | 20.535 | 632,049 | 320,478 |

The reference used a fresh `Enum.find(WorkflowOperatorCatalog.list(), ...)`
per ID, or `validate_digest/1` followed by `build/1`. The current paths
were `WorkflowOperatorCatalog.fetch/1` and `OperatorTaskEnvelope.prepare/1`.
The preparation input was `export.summary_json` with 2,048 values (i/17,
starting at 1); each batch checked the same sealed input ten times, without
caching between calls. Each receiver still verifies its own copy.

The ordered catalog and empty-input task lists, encoded with
`KyuubikiWeb.CanonicalJson`, had matching SHA-256 values on both trees:

- Catalog: `3a48afd815ca43c17a2b34563127981d640f6a3ce37fff3f691224aad2cb8ae6`.
- Tasks: `6ea1f7f971d084a6a64ee570bb74a288916f669fc56aaa32d5f57d391348fbf8`.

Across **separate** runs the full-list control (143 enumerations) varied
from 241 to 570 ms, so these are local preparation probes, not a claim of
solver speedup or a timing threshold for CI.

## Native recovery across storage boundaries

The [native receipt tests](../workers/rust/crates/cli/tests/support/headless_workflow_native_receipt_recovery.rs)
use two local Agent processes and stop Orchestra at a specific boundary.
The current tree ran against a fresh PostgreSQL 18.3 cluster on a private
Unix socket. Four tests emitted nine distinct job receipts, all reaching
recovery generation 2. The eight completions each added only the pending
scoring step; none re-ran the completed work.

| Interruption | Jobs | Outcome after restart |
| --- | ---: | --- |
| Native result checkpoint committed | 7 | Five branch cases, one raw input and one lost Agent receipt completed. |
| Native reply observed, no result checkpoint, Agent intact | 1 | Recovered the original receipt, then completed. |
| Same interruption, Agent also restarted | 1 | Job failed with `recovery_blocked`. Zero new starts, including after another Orchestra restart. |

In the blocked case a dispatch record and a prior solve checkpoint survived,
but neither held the missing native result. The journal bytes and retained
recovery state were checked again. A passing test here **does not** mean the
job completed. No owned test schema remained when the temporary cluster
stopped. This is process interruption on one machine, not a power-loss test.

The SQLite controls passed the same four test patterns (nine jobs), using
the same assertions, not the same database or job IDs. A separate
[typed dispatch test](../workers/rust/crates/cli/tests/support/headless_typed_task_identity.rs)
checked that an unadvertised capability causes zero starts. Five Rust and
five Elixir tasks then executed. After Orchestra restarted, fetching each
original result and rejecting each changed input left the count at ten.
These were receipt reads, not new publication or permission to replay.

## Local handoff

The [browser regression](../tests/integration/workbench-study-session-live.mjs)
uses a built Workbench in Chromium, a separate Rust SDK example, an isolated
SQLite database, an Orchestra restart, and two local native Agents. There
are two graph families and three trials, not three independent graph families.

| Trial | Actual resolved boundaries | Completed / skipped / failed | Agent starts by segment | Uninterrupted |
| --- | --- | ---: | ---: | ---: |
| thermal | 2, 3, 8 | 8 / 0 / 0 | 1 + 0 + 1 | 2 |
| ramp | 6, 14, 27 | 18 / 9 / 0 | 2 + 2 + 0 | 4 |
| tutorial | 6, 14, 27 | 18 / 9 / 0 | 2 + 2 + 0 | 4 |

The last two requested stops at 5 and 13 and drained parallel work to 6 and
14. The next host started at the actual boundary. The browser checked ordered
receipt IDs, independently read the published job and compared displayed
values with it. Artifacts and lineage matched the uninterrupted controls.
The storage/RPC, lifecycle, scheduler and operator-boundary reruns matched on
all three summaries after excluding newly assigned session and control IDs.
A competing advance returned 409; a fresh reader reconciled the accepted
revision. Loss of the two 202 replies and a separate no-matching-Agent
case caused zero additional solver starts. These are
bounded scenarios, not a general exactly-once execution guarantee.

## Reproduction and limits

Use a disposable test environment, no production database or model provider.
Run from the repository root with the existing local toolchains and dependencies:

```sh
node --import ./apps/frontend/test/support/register-alias-loader.mjs apps/frontend/test/benchmarks/workbench-study-session.bench.ts
cargo test --manifest-path sdks/rust/Cargo.toml --locked --lib measure_large_receipt_rules -- --ignored --nocapture
node --import ./apps/frontend/test/support/register-alias-loader.mjs --test apps/frontend/test/workflow/workbench-study-session.test.ts apps/frontend/test/workflow/workbench-layer-boundaries.test.mjs
cargo build --locked --manifest-path sdks/rust/Cargo.toml --example study_session
KYUUBIKI_STUDY_SDK_FILE_CHECK=1 node --test tests/integration/workbench-ui-checkpoint-documents.test.mjs
npm --prefix apps/frontend run typecheck
npm --prefix apps/frontend run test:unit:coverage -- --out-dir tmp/coverage/frontend/v8-study-c
```

For Elixir, use `apps/web`, `MIX_ENV=test` and a clean isolated test store.
`study_session_test.exs` traces the two segment boundaries; the native
checkpoint test prints the 512/32 lookup sample under `--trace`. Time only
one benchmark at once.

```sh
mix compile --warnings-as-errors
mix xref graph --no-compile --format cycles
mix xref graph --no-compile --label compile --format cycles
mix run --no-compile --no-start ../../scripts/orchestra-metadata-benchmark.exs
mix test --no-compile --warnings-as-errors test/kyuubiki_web/storage/database_migrations_test.exs test/kyuubiki_web/storage/central_database_test.exs
mix test --no-compile --warnings-as-errors test/kyuubiki_web/playground/agent_connection_preflight_test.exs test/kyuubiki_web/playground/agent_registry_test.exs test/kyuubiki_web/playground/agent_pre_dispatch_rejection_test.exs test/kyuubiki_web/playground/agent_rpc_limits_test.exs
mix test --no-compile --warnings-as-errors test/kyuubiki_web/jobs test/kyuubiki_web/api/job_audit_api_test.exs test/kyuubiki_web/analysis_solver_submissions_test.exs
mix test --no-compile --warnings-as-errors test/kyuubiki_web/orchestra/workflow_*reconciliation_test.exs test/kyuubiki_web/orchestra/workflow_legacy_recovery_test.exs test/kyuubiki_web/orchestra/workflow_terminal_commit_test.exs test/kyuubiki_web/orchestra/workflow_registry_outage_test.exs
mix test --no-compile --warnings-as-errors test/kyuubiki_web/orchestra/distributed_recovery_test.exs test/kyuubiki_web/playground/agent_task_uncertain_dispatch_test.exs
mix test --no-compile --trace test/kyuubiki_web/study_session_test.exs
mix test --no-compile --seed 230 --warnings-as-errors test/kyuubiki_web/workflow_case_map_test.exs test/kyuubiki_web/workflow_parallel_solves_test.exs test/kyuubiki_web/workflow_graph_preflight_test.exs test/kyuubiki_web/workflow_graph_feedback_test.exs test/kyuubiki_web/workflow_graph_provenance_test.exs test/kyuubiki_web/study_session_test.exs test/kyuubiki_web/orchestra/workflow_dependency_boundaries_test.exs
mix test --no-compile --trace test/kyuubiki_web/orchestra/workflow_native_result_checkpoint_test.exs:286
mix test --no-compile test/kyuubiki_web/orchestra/workflow_dependency_boundaries_test.exs test/kyuubiki_web/orchestra/workflow_cancellation_state_test.exs
mix test --no-compile --warnings-as-errors --seed 3911
mix test --no-compile --warnings-as-errors --seed 1706
```

For PostgreSQL use the [disposable database instructions](../apps/web/test/README.md#postgresql-recovery-tests).
In `apps/web` the targeted files are `test/kyuubiki_web/storage/database_postgres_test.exs`
and `test/kyuubiki_web/orchestra/workflow_typed_postgres_test.exs`.
From `workers/rust`, with the test URL supplied only for the PostgreSQL
cases, the native restart tests are:

```sh
cargo test --locked --offline -p kyuubiki-cli --test headless_live real_typed_postgres_ -- --ignored --test-threads=1 --nocapture
cargo test --locked --offline -p kyuubiki-cli --test headless_live real_typed_ -- --test-threads=1 --skip real_typed_postgres_
```

The live browser regression additionally requires the built frontend, matching
test-mode Web modules, native Agent, SDK example and Chromium. See the
[source-run prerequisites](tensor-recalibration-20261228.md). From the root:

```sh
npm --prefix apps/frontend run build
node tests/integration/workbench-study-session-live.mjs
```

Each live run prints an evidence directory. Review `summary.json`,
`faults.json`, `race.json`, the per-trial reviewed and uninterrupted results,
browser traffic and screenshots together. They are local artifacts; rerunning
does not replace a retained qualification receipt.

| Regression | Outcome |
| --- | --- |
| Web, SQLite after storage and Agent changes | 4,271 passed, 83 skipped, 0 failed |
| Web, memory default including cancellation (some fixtures select a database explicitly) | 370 passed, 11 excluded by selection, 0 failed |
| Web, temporary PostgreSQL 18.3, storage and typed-workflow suites | 16 passed, 0 failed |
| Native PostgreSQL recovery, opt-in | 4 tests passed; 8 jobs completed, 1 deliberately blocked |
| Native SQLite recovery and task identity | 5 tests passed; same nine recovery scenarios plus the separate ten-task receipt check |
| Rust SDK, offline and locked | 496 passed, 67 ignored, 0 failed; the timing test is opt-in |
| Frontend unit and coverage run | 2,818 passed, 2 skipped, 0 failed; typecheck and production build passed |
| Workbench receipt and layer tests | 36 passed |
| Browser document tests including SDK file check | 11 passed |

These suites overlap. The [study evidence list](../config/architecture/module-function-coverage-evidence/study-handoff.json)
now follows the split sources. No qualification or grade changed: the
registry still reports 49/81 required coordinates, 193/220 dimension
grades and 63/109 named scenarios met. There are 25 open P0 coordinates
and one external P0 gate. Passing a structural check or re-reading a retained
report does not clear them.

No installed WebView, WebKit, remote hosts, production data, physical
power loss, real model call or new release was part of this run.
