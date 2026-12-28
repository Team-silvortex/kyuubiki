# Solver, Task IR and completion checks (2026-12-28)

Local diagnostics for daji 3.10.6, macOS arm64, working tree based on `0bbdf81340dc66e8af4c822937cf41b01cc7ae27`.
These are neither installed-app checks nor a new Linux qualification. The
[previous Linux diagnosis](../releases/usability-evidence/3.10.4/benchmark-1m-diagnostic.json)
and [December 27 calibration](tensor-recalibration-20261227.md) stand separately.
[Compact observations](../evidence/operator-screening/solver-taskir-local-20261228.json)
retain run times, memory, typed outputs, independent comparisons and SDK decisions.

## The registry is not an acceptance test

Of 13 architectural modules, 12 have open targets. Only `contracts` meets all four
of its current targets; it has no named scenario requirement. Of the 81 required
module/paradigm pairs, 49 meet their target. 60 of 104 named scenarios meet theirs.
20 of the 32 open pairs already meet their dimension grades but lack required scope.
25 open pairs are P0; the separate external usability gate is also open.
A populated matrix or a weighted dimension score is not a product pass rate.

[![Offline coverage report showing blocked release and outstanding targets](../docs/assets/screenshots/coverage-targets-3106.png)](../docs/assets/screenshots/coverage-targets-3106.png)

Run `make check-module-function-coverage-tensor` and open
`tmp/module-function-coverage-tensor.html`. The offline page was checked with
JavaScript disabled at 320, 390, 768, 1180 and 1540 px. Keyboard navigation from a
link to the matching detail and back passed for the first, middle and last targets
at each smaller width and for all 81 on desktop (93 round trips). The report uses
retained evidence, not an implicit rerun of every registered command.

## Local numerical checks

Five separate problems, each with 1,000,000 elements and 1,000,001 nodes. Each
campaign repeated each problem three times. A ran alongside solver regression,
B after it. Both use the corrected code, so these are **not** before/after speedups.
RSS is the isolated case process high-water mark, not a total for all processes.

| Problem | A median ms | B median ms | B peak KiB | Selected output |
| --- | ---: | ---: | ---: | --- |
| `beam-line-1m` | 1307.945 | 512.063 | 903408 | 14.222222 mm; 29 MPa |
| `thermal-beam-line-1m` | 750.322 | 517.386 | 965904 | 11.2 mm; zero stress |
| `nonlinear-spring-chain-1m` | 2425.014 | 1534.077 | 1168656 | 350 N; free residual 3.411e-13 N |
| `modal-frame-2d-1m` | 1432.276 | 922.638 | 1106144 | 0.914461684 Hz |
| `modal-frame-3d-1m` | 3019.632 | 1972.732 | 1680880 | 0.914461684 Hz |

- Static, statically determinate cantilevers: recover actions from the free end
  and integrate from the support with compensated accumulation. The general
  matrix path is still necessary for other supports and explicit solver options.
  Against closed forms, max displacement errors were 6.94e-18 m (mechanical)
  and 1.74e-18 m (thermal); max mechanical moment error was 9.10e-13 N m.
  Both energy discrepancies were zero at reported precision. Free thermal
  curvature must not produce a spurious stress to satisfy a positive-value test.
- Nonlinear chain: preserve local extension through increments and line search.
  Comparing against a separate scalar root by bisection gave a max displacement
  difference of 3.16e-9 m and a force difference of 1.36e-10 N or less.
  Do not reconstruct small extensions by subtracting large rounded coordinates.
- Both frame fixtures exercise the **first axial mode only**. The mass/stiffness
  pencil is evaluated before row normalization, with bounded iteration and a
  residual check. Relative frequency error vs the continuum reference was
  2.19e-7; max normalized shape error was 2.74e-7 or less. These cases do not
  qualify multi-mode bending, general meshes or all spatial frame modes.
- The medium physics matrix produced 38/38 successful cases with typed output
  pairs. This checks reporting, not independent numerical correctness for all 38.
  The two medium frame material paths each converged in 12 iterations. The
  local summary round trip used a real benchmark binary, not a remote host.

## Benchmark evidence is not a default pass

The 18 checked-in baselines contain 69 case rows (32 distinct IDs). Every
row matched the current catalog by family and node, element and DOF counts.
Each was run separately with one repetition in the legacy in-process scope;
all 69 produced both timing and RSS comparisons. Five older core archives
lacked the matrix field and initially failed to load. Only saved archives of
the original format get that fallback, not live child responses.

In a negative control, all timings and peak RSS in a local copy of a two-run
axial bar baseline were replaced with zero. With both gates on, the old binary
reported +0.00% for both and exited 0. The fixed one reports two unavailable
metrics and exits 1. Independent tests cover missing only one metric,
duplicate rows, shape mismatch, valid short timings and zero physical output.
No checked-in baseline was rewritten. See `saved_baseline_checks` in the
compact observations for case IDs and the exact gate configuration.

## Completion must be earned

The CLI now maps six built-in Task IR solver IDs, including the mechanical beam,
thermal beam and nonlinear spring chain. Running a benchmark locally is different
from dispatching that operator through Orchestra to an Agent. In particular, a
partial nonlinear solve must retain diagnostics without releasing the next step.

A temporary Orchestra with SQLite and a local Rust Agent served the public
Rust, Python and Elixir clients. The plans were synthetic, not generated by a
model. Each SDK executed the same four decisions:

| Decision | Agent successes / requests per SDK | Expected plan | Observed on all three |
| --- | ---: | --- | --- |
| Single success | 1/1 | complete | complete |
| Iteration limit | 0/1 | stop | stopped |
| Two successes | 2/2 | complete | complete |
| Mixed batch | 1/2 | stop for reconciliation | stopped, partial receipt retained |

That is 12 plan decisions, **12 successful solves and 6 intentional failures**
across 18 Agent requests. A failed step is not a completed study. The clients
checked a displacement of 0.0012 m on the success path. No paid API was called.
The [shared negative fixture](../tests/fixtures/model-task-completion.json) and
checkpoint tests separately exercise contradictory or missing execution evidence.
After a JSON round trip, an ambiguous batch requires reconciliation; a local
row mismatch must not erase the other verified rows or automatically resubmit work.

## Reproduce

Use the repository's prepared offline dependencies and isolated test settings.
For the commands below start in `workers/rust`. Substitute each ID in the table
for `beam-line-1m`. The opt-in integration tests require the local test toolchains,
including Mix, the SDK clients and loopback sockets.

```sh
cargo +1.88.0 build --release --locked --offline -p kyuubiki-benchmark
target/release/kyuubiki-benchmark --matrix structural-extended --profile 1m --case-exact beam-line-1m --repeat 3 --format json
cargo +1.88.0 test --release --locked --offline -j 2 -p kyuubiki-benchmark --bin kyuubiki-benchmark million_structural_chain_fields_match_independent_references -- --ignored --nocapture --test-threads=1
cargo +1.88.0 test --release --locked --offline -j 2 -p kyuubiki-script-runner --bin kyuubiki-script-runner local_material_binary_round_trips_through_remote_summary -- --ignored --nocapture
cargo +1.88.0 test --release --locked --offline -j 2 -p kyuubiki-cli --test headless_live -- orchestra_chains:: orchestra_modal:: orchestra_completion:: --test-threads=1
cargo +1.88.0 test --release --locked --offline -j 2 -p kyuubiki-cli --test headless_live -- --ignored --exact model_task_clients::three_public_sdks_check_real_completion --nocapture --test-threads=1
```

From `apps/web`:

```sh
mix test test/kyuubiki_web/orchestra/operator_task*test.exs test/kyuubiki_web/api/operator_task*test.exs test/kyuubiki_web/workflow_quality_execution_recovery_test.exs
```

Still open: the Linux rerun on the same revision, heterogeneous and reordered
assembly, multi-mode verification, independent physical measurements, installed
Workbench journeys, and real cross-host or crash/restart acceptance. This local
run does not raise any retained qualification grade or approve a release.
