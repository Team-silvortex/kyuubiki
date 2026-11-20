# Dense LU Zero-Multiplier Performance

Date: November 20, 2026. Baseline: `feadb4f2`; current: that revision plus the
`linear_dense` optimization and its regression tests. Package metadata remains
3.7.8. Existing Agent recovery and tensor work is separate; no installed service,
App, product version, numerical tolerance or algorithm-selection threshold changed.

## Measured Gap And Change

The prior core benchmark attributed approximately 99% of plane-case time to the
linear solve. The small-system route uses dense pivoted LU at up to 1024 free
DOFs. Its inner loop performed a fused multiply-add and finite check for every
trailing entry even when the elimination multiplier was exactly zero.

For finite operands under the solver's ordinary floating-point semantics, a
zero multiplier cannot change a nonzero value or positive zero. Negative zero
is different: the fused operation may change its sign. The new private tail
kernel skips the arithmetic only for the former values and retains `mul_add`
for negative zero. Nonzero multipliers, including subnormal ones, retain the
original update and finite checks. Matrix prevalidation, row equilibration,
pivot selection, refinement, original-equation validation and every factorization
cancellation checkpoint remain unchanged. There is no near-zero threshold.

This initial optimization still scans trailing rows; the row-state follow-up
below removes repeated scans where safe. Neither changes dense storage or cubic
worst-case complexity. Engine/operator ownership and public contracts are unchanged.

## Linux Release Comparison

Both binaries were built before measurement in the isolated Linux x86_64 CI
workspace using Rust 1.95.0, default release optimization, `--locked --offline`
and four build jobs. The solver sources were checksum-matched before preserving
the old executable. The physical host is the Ryzen 7 7735H lab machine; daily
services were neither stopped nor replaced. No owned compilation or other test
ran on that host during the paired measurement.

The native harness ran all six `core/large` cases with 31 samples per revision,
alternating adjacent AB/BA order and using a fresh child per sample. No sample
was discarded or retried. All 372 records succeeded; sampling took approximately
70 seconds. The unchanged 25% time/20% RSS regression gate passed. Independent
artifact checks confirmed counts, order, summary medians and RSS maxima, plus
identical retained numerical summaries across all 62 attempts per case.

Executable SHA-256 before:
`2d9bc744131b4ac6d3185becd9d5bd4282ea78568c4755d651ea4ea4beb53ff9`.
After: `91795923674c5c991c7eb3b5946a87be943f9011c156d3378fe2b17b55703222`.
The temporary baseline executable was removed after verification; no binary or
generated measurement payload is added to Git.

| Case | Before median, ms | After median, ms | Time change | Peak RSS change |
| --- | ---: | ---: | ---: | ---: |
| `axial-bar-large` | 0.1440 | 0.1418 | -1.52% | +1.91% |
| `truss-roof-large` | 111.6924 | 48.6605 | -56.43% | +0.67% |
| `space-frame-large` | 260.3380 | 54.0189 | -79.25% | +2.50% |
| `plane-panel-large` | 663.5791 | 168.8303 | -74.56% | -0.27% |
| `plane-quad-panel-large` | 661.2696 | 168.8841 | -74.46% | -0.32% |
| `heat-plane-quad-large` | 72.3042 | 19.3049 | -73.30% | +0.58% |

Reported node/DOF counts are not necessarily the reduced free-system dimensions.
The axial case does not exercise this LU optimization and is below the 1-ms
timing-only gate floor; its small difference is not claimed as an improvement.
The recorded residuals, displacement/stress maxima, iteration counts, matrix
nonzero counts, preconditioner choices and workload shapes were unchanged. These
summaries are not a full nodal-field dump; full-factor and repeated-solve bit
comparisons are independently covered by the tests below.

A separate serial release microbenchmark alternates the frozen old factorization
and current implementation, checks every factor bit after each sample, and uses
three warmup pairs followed by nine measured pairs. Matrix cloning is outside
the timer; validation, equilibration, pivoting and factorization are included.

| Input | Before median, ms | After median, ms |
| --- | ---: | ---: |
| 512-row narrow-band matrix, with signed zeros | 113.3255 | 25.0968 |
| 256-row dense matrix | 14.3122 | 14.2888 |

The latter shows no observed material regression in this run, not a universal
dense-matrix performance guarantee. The benchmark has no host-dependent unit-test
time assertion. Raw core reports remain disposable ignored `tmp/` outputs.

## Reliability And Reproduction

New tests compare the previous update bit-for-bit across both zero signs,
subnormal/maximum finite operands, deterministic random finite bit patterns,
genuine overflowing updates, and tiny nonzero multipliers. Full factors and
repeated solves agree across banded/dense matrices, reversed rows and binary
scales from 2^-1000 through 2^990. Invalid dimensions, singular/nonfinite matrices,
factorization cancellation at multiple checkpoints and fresh replay stay covered.

Mac ARM64 Rust 1.88.0 passed 240 linear-related tests (four opt-in benchmarks
excluded), plus strict Solver library/test Clippy. Linux passed all 22 dense
tests in release mode, including the explicitly invoked paired microbenchmark.
The Linux release run of the existing CI general library partition also passed
1156 tests, with 35 opt-in tests ignored and 44 material-search tests left to the
existing separate CI partitions. The new factorization microbenchmark is one of
those 35 and was run explicitly above. This is not a full-workspace test claim.

An additional Mac debug attempt at that general partition was deliberately
interrupted after more than eleven minutes in the expensive modal-search tests;
it is not counted as a pass. The bounded Mac rerun with `--skip modal_frame_spectrum`
passed 933 tests in 3.37 seconds, with ten opt-in tests ignored and 292 filtered
out. Thus Linux has the completed general-partition result; Mac has the linear
and non-spectrum regression results, not complete modal-search qualification.
No CI partition or existing test exclusion was changed for this optimization.

```text
cargo test --locked --offline --manifest-path workers/rust/Cargo.toml -p kyuubiki-solver --lib linear_
cargo test --release --locked --offline --manifest-path workers/rust/Cargo.toml -p kyuubiki-solver --lib paired_zero_multiplier_factorization_cost -- --ignored --nocapture --test-threads=1
```

For end-to-end reproduction, retain the pre-change release benchmark executable,
build the current one with the same toolchain/profile, then use the paired CLI
described in [testing and CI](../docs/testing-and-ci.md), selecting `core`, `large`
and 31 repeats. Do not compare against the earlier debug timing campaign.

The tensor records a narrow `verified` solver benchmark/numerical claim only.
This is bounded dense-LU performance evidence, not 1M-scale, installed-Agent,
remote SDK, Windows or complete modal production qualification. No Mac performance
claim is made. Large sparse algorithms, dense-memory cost, sustained tail latency
and complete workflow cost remain separate optimization targets.

## Same-Day Row-State Follow-Up

The next stage compares against the first optimization above, not the original
unoptimized implementation. Its baseline executable digest is exactly the prior
after-digest, `91795923674c5c991c7eb3b5946a87be943f9011c156d3378fe2b17b55703222`.
Source checksums also matched before preserving that executable. The Linux host,
Rust 1.95.0 toolchain, release settings, six cases, 31 samples per side, AB/BA
order, process isolation and unmodified performance gates are unchanged.
The final row-state executable SHA-256 is
`5f563de27aa53c30cc9416f460112b4a4e100cd4d61ed25e8317b69cd9358027`.
The temporary prior-stage executable was deleted after measurement.

A temporary boolean per row conservatively records whether its remaining tail
can contain negative zero. It is initialized after equilibration, swapped with
each pivot row, and refreshed during every executed tail update. A zero
multiplier and a false flag now need no tail traversal. True flags still run the
exact signed-zero handling. Nonzero updates record newly underflowed negative
zeros, so later zero multipliers cannot skip required sign changes. Consumed
prefix entries can only cause an extra scan, never an unsafe skip. The state
is discarded after factorization; it is not a persisted cache, Engine contract
or mutable part of the reusable factor.

All 372 attempts succeeded in approximately 20 seconds of sampling. Independent
checks reproduced the summary medians and RSS maxima and confirmed unchanged
retained numerical diagnostics in every sample of each case. No sample was
filtered or retried. The same 25% time/20% RSS gate passed.

| Case | Prior-stage median, ms | Row-state median, ms | Incremental time change |
| --- | ---: | ---: | ---: |
| `axial-bar-large` | 0.1298 | 0.1572 | +21.07% |
| `truss-roof-large` | 46.6861 | 33.0415 | -29.23% |
| `space-frame-large` | 51.6652 | 5.7526 | -88.87% |
| `plane-panel-large` | 162.2926 | 53.1099 | -67.28% |
| `plane-quad-panel-large` | 162.1482 | 54.0257 | -66.68% |
| `heat-plane-quad-large` | 18.9154 | 7.1336 | -62.29% |

The axial control does not use this LU path. Its observed increase of about
0.027 ms is retained, not hidden as a speedup; both medians are below the
existing 1-ms timing floor. Observed RSS maxima fell between 4.48% and 22.18%,
but the implementation adds a small row-state vector, not a memory-saving
algorithm. Do not attribute those process high-water-mark differences to reduced
matrix storage. End-to-end figures here mean the benchmark's complete solve,
not an Agent RPC or a distributed research workflow.

New state-transition regressions cover negative zero created by nonzero
underflow, its later sign change and flag clearing, consumed-prefix false
positives, empty tails, and pivot permutations. The full reference-factor and
repeated-solve bit checks remain active. Mac's bounded non-spectrum regression
passed 936 tests (11 opt-in tests ignored, 292 spectrum tests filtered), and
strict Solver library/test Clippy passed. No CI partition was changed.

The incremental microbenchmark is
`linear_dense::elimination_tests::paired_cached_negative_zero_row_cost`. It
compares the frozen previous scan-only kernel against current factorization,
with both signed-zero and positive-zero narrow-band inputs plus a dense control.
Run it alone in release mode with `--ignored --nocapture --test-threads=1`.
Its three warmup pairs and nine measured AB/BA pairs each check every factor bit.
This extends the same narrow verified tensor claim, not a new qualification.

| Incremental factorization input | Scan-only median, ms | Row-state median, ms |
| --- | ---: | ---: |
| 512-row narrow band, signed zeros | 23.6033 | 2.0571 |
| 512-row narrow band, positive zeros | 23.3709 | 1.6953 |
| 256-row dense control | 13.7142 | 13.7607 |

The dense control's +0.34% is retained; a bounded measurement is not a claim that
the metadata is free on every input or host. Linux passed all 26 dense tests,
including both explicit serial microbenchmarks. The original pre-first-stage
benchmark also ran, but its cumulative gains are not substituted for the
incremental comparison above.

The final Linux release CI-general library partition passed 1159 tests, with 36
opt-in entries ignored and the same 44 separately partitioned material-search
tests filtered out. Both dense microbenchmarks were explicitly run above.
Mac strict Clippy, formatting, documentation inventory/book, tensor checks and
repository line limits passed. Daily Linux service PIDs and start times stayed
unchanged. No commit/push, installation or full-workspace qualification was done.

## Same-Day Lazy Pivot-Tail Follow-Up

The third stage uses the row-state executable above as its baseline, SHA-256
`5f563de27aa53c30cc9416f460112b4a4e100cd4d61ed25e8317b69cd9358027`.
The initial lazy pivot-tail executable SHA-256 is
`4ddf65e3178c5fd2360b5b9f6f5ae9b89ce8e8b97168983500b90a3109b5a779`.
These are incremental measurements against the previous stage, not cumulative
gains against the original scalar loop. Toolchain, host, release settings,
six-case workload, 31 samples per side, AB/BA child-process isolation and the
25% time/20% RSS gates remain unchanged. No owned compilation or other test ran
on the Linux host during sampling.

Nonzero elimination multipliers previously updated the entire trailing row even
when the pivot row ended with exact zeros. The kernel now finds the last strictly
nonzero pivot coefficient after pivoting and prior fill-in. Discovery happens
at most once per pivot, lazily on its first nonzero multiplier. A diagonal input
therefore incurs no extra pivot-tail discovery. There is no inferred bandwidth,
approximate-zero threshold, discarded subnormal or cached original sparsity map.

The active prefix keeps the original fused arithmetic and finite checks. The
known-zero suffix can only require an existing negative zero to change sign;
it uses the row's pre-update negative-zero flag. A negative zero newly created
in the active prefix is retained even when the suffix scan is skipped. Both
the row metadata and pivot bound are temporary factorization state. Public
contracts, cancellation checkpoints, singularity criteria, refinement and
original-equation validation are unchanged. Storage remains dense and worst-case
factorization remains cubic.

All 372 samples passed in approximately eight seconds. Independent checks
confirmed AB/BA ordering, counts, medians, RSS maxima and identical retained
numerical diagnostics across every attempt of each case. No sample was filtered
or retried. The raw reports remain ignored disposable outputs under
`tmp/dense-pivot-span-initial-20261120/` locally and in the isolated Linux test tree.
These first measurements precede the early-exit correction described below;
they are retained, not substituted for the corrected code's final measurement.

| Case | Row-state median, ms | Initial pivot-tail median, ms | Incremental time change | Peak RSS change |
| --- | ---: | ---: | ---: | ---: |
| `axial-bar-large` | 0.1564 | 0.1198 | -23.45% | +5.67% |
| `truss-roof-large` | 32.5212 | 28.6123 | -12.02% | +10.64% |
| `space-frame-large` | 5.8626 | 5.4169 | -7.60% | +7.38% |
| `plane-panel-large` | 53.2811 | 13.4273 | -74.80% | +4.91% |
| `plane-quad-panel-large` | 54.1562 | 13.9272 | -74.28% | +4.18% |
| `heat-plane-quad-large` | 6.9193 | 2.6619 | -61.53% | +6.17% |

The axial control does not use this LU route and stays below the existing 1-ms
timing floor; its reduction is not attributed to this optimization. RSS maxima
increased in every case, by 260--780 KiB, and are retained rather than presented
as memory savings. They remain below the unchanged regression gate. The paired
reports contain complete benchmark-solve costs, not Agent RPC or research-loop
latency, and their numerical summaries are not complete nodal-field snapshots.

The separate test module `linear_dense_tail_span_tests.rs` covers both zero signs,
subnormal coefficient retention, finite range boundaries, negative-zero creation
and removal, fill-in and pivot permutations, and diagonal repeated solves. The
existing full-factor bit comparisons, input rejection and cancellation/replay
tests remain active. Mac's bounded non-spectrum regression passed 941 tests,
with 13 opt-in benchmarks ignored and 292 spectrum tests filtered. Strict Solver
library/test Clippy passed. No CI partition or test exclusion changed.

Two opt-in serial release comparisons separate the row-update kernel from whole
factorization. `paired_pivot_zero_suffix_kernel_cost` excludes bound discovery
and allocations from its timer; `paired_pivot_zero_suffix_factorization_cost`
includes validation, equilibration, pivoting, row metadata and lazy bound
discovery, excluding only input cloning. Both compare against frozen preceding
row-state code, use three warmup pairs plus nine measured AB/BA pairs, and verify
result bits after each sample. Their host-dependent times are measurements,
not unit-test pass thresholds. They extend the same narrow verified tensor
claim; no new physical or deployment qualification is asserted.

### Diagonal Control Found A Regression

The first whole-factor comparison exposed a diagonal regression despite lazy
bound discovery. The frozen preceding implementation took 0.742946 ms versus
1.018727 ms with the initial pivot-tail change, about +37%. The same run measured
2.046380 -> 1.479027 ms for a signed-zero banded input and 13.509342 -> 13.628106 ms
for the dense control. A passing core suite alone did not expose this weakness.

The corrected implementation explicitly exits the per-row loop immediately after
storing a zero multiplier when the row has no negative zero to repair, before
forming tail slices or invoking bound-selection logic. It still reaches the
existing checkpoint after each pivot. The cancellation/replay regression now
also exercises a pure diagonal input, not only the original zero-heavy banded
matrix. No tolerance or performance gate was relaxed to accommodate the failed
control; the initial observations above remain part of this record.

### Final Corrected Measurement

The corrected executable SHA-256 is
`3ebbbbcf6e0eca10ca6f2bc0da46330758ca65f6b55d2443638cfdc56d697e07`.
It was paired against the same row-state baseline, not the initial pivot-tail
version. All 372 fresh samples passed, with the same 31 AB/BA pairs per case,
process isolation, toolchain and unchanged gates. Sampling took approximately
seven seconds; no owned remote compilation or other test overlapped it. Counts,
order, summary medians, RSS maxima and retained numerical diagnostics were
independently verified again. The corrected run's raw reports are under
`tmp/dense-pivot-span-20261120/`; the initial run remains separately retained.

| Case | Row-state median, ms | Corrected median, ms | Incremental time change | Peak RSS change |
| --- | ---: | ---: | ---: | ---: |
| `axial-bar-large` | 0.1380 | 0.1586 | +14.96% | +9.29% |
| `truss-roof-large` | 32.9307 | 30.6855 | -6.82% | +12.28% |
| `space-frame-large` | 6.2444 | 5.4414 | -12.86% | +8.81% |
| `plane-panel-large` | 53.0239 | 13.3592 | -74.81% | +5.81% |
| `plane-quad-panel-large` | 54.4424 | 14.3992 | -73.55% | +5.25% |
| `heat-plane-quad-large` | 6.8179 | 2.6796 | -60.70% | +8.81% |

The axial control's approximately 0.021-ms increase and all RSS increases are
retained. The former does not exercise this LU route; the latter are process
high-water marks, not an allocation profile. This does not establish reduced
memory use. No sample from the initial run is substituted into the final run,
and neither campaign is treated as a universal bound on performance.

Final serial whole-factor controls, including bound-discovery overhead:

| Input | Row-state median, ms | Corrected median, ms |
| --- | ---: | ---: |
| 512-row narrow band, signed zeros | 2.046830 | 0.978987 |
| 512-row positive-zero diagonal | 0.754924 | 0.564003 |
| 256-row dense control | 13.506033 | 12.443399 |

The intermediate early-exit check also removed the diagonal slowdown
(0.791505 -> 0.572601 ms) with a near-flat dense control
(13.730778 -> 13.689009 ms). The final dense improvement is therefore treated as
a host/code-generation-dependent observation, not an assumption used for safety
or a guaranteed speedup. The control's purpose is to catch obvious transferred
cost, which the first version demonstrated could be missed by the six cases.

The final kernel-only comparison used 4096 columns and 128 independent rows per
sample. For an active prefix of 64 columns, per-row medians were
9.764273 -> 0.146297 microseconds without negative zeros and
9.729281 -> 2.054656 microseconds with them. The fully active control was
9.823211 -> 8.938969 microseconds. Bound discovery and row allocation are outside
those kernel timers; use the whole-factor/core figures for overall cost.

Linux release passed all 33 dense tests, explicitly including four opt-in
benchmarks. The older two benchmark names also ran against the current code;
their cumulative gains are not substituted for the incremental controls above.

The final Linux release CI-general library partition passed 1164 tests in 54.20
seconds, with 38 opt-in entries ignored and the same 44 separately partitioned
material-search tests filtered. Final Mac non-spectrum regression passed 941
tests, with 13 ignored and 292 filtered; strict Solver library/test Clippy passed.
Formatting, documentation book/inventory, tensor checks and self-test, and the
800-source/2000-document line audit passed. The tensor still reports two maturity
gaps, 29 evidence-grade gaps and 23 P0 gaps; its aggregate status is still blocked.
This narrower performance evidence does not erase unrelated qualification gaps.

The temporary baseline binary was removed. Both local raw campaigns total less
than 1 MiB and remain ignored; no generated binaries were added to Git. Linux
daily-service PIDs and start times remained unchanged. No installed App/runtime
was replaced, and no commit or push was performed. This is not a full-workspace,
Windows, million-node sparse-solver or distributed-workflow qualification.

## Same-Day Pivot Profiling And Scoring Follow-Up

The next baseline is the preceding final executable,
`3ebbbbcf6e0eca10ca6f2bc0da46330758ca65f6b55d2443638cfdc56d697e07`.
The remaining truss cost could not previously be attributed to factorization,
substitution or verification: the direct dense SPD route returned no inner
timings. It now reports five non-overlapping phases: sparse-to-dense conversion,
factorization, initial substitution, refinement, and final original-equation
validation. Refinement includes any residual checks and correction solves. Empty
systems retain empty stages; failures and cancellation still return errors rather
than a successful partial profile. Prevalidation and thresholds are unchanged.

The benchmark hotspot selector also used to consider `solve_spd_system` a
kernel merely because of its prefix, so a parent total could hide all its child
timings. It now prefers valid nested kernel times, excluding that parent when
children are available. Missing, negative or nonfinite child times cannot hide
an available parent. Report integration is checked on real medium truss and
plane workloads, in addition to synthetic selector tests. Stage RSS values are
still surrounding-profiler snapshots, not independent per-phase peak allocation
measurements. Detailed timings cover this direct SPD route, not every prepared
solver or direct LU caller.

An exploratory Linux release run used nine repetitions per case in a fresh
process per case. The truss factorization median was 26.513 ms, substitution
0.544 ms, refinement 0.026 ms and final validation 0.025 ms, against a 28.253-ms
case median. Thus factorization, not weakening equation checks, was the relevant
next target. These exploratory repeats share each case process; they are not
interchangeable with the separate fresh-process-per-sample paired campaign.

### Rejected Candidates

A sparse column-plan candidate skipped internal exact-zero pivot coefficients
only when the target row had no negative zero. Despite passing bit comparisons,
it introduced a density scan and temporary index vector. Whole-factor controls
against the frozen prior lazy-tail version showed the following medians:

| Input | Prior median, ms | Rejected column-plan median, ms |
| --- | ---: | ---: |
| 512-row gapped | 0.680365 | 0.710631 |
| 512-row narrow band | 0.635912 | 0.703658 |
| 512-row diagonal | 0.557014 | 0.629499 |
| 256-row dense | 12.439640 | 12.501095 |

A second candidate replaced division of an exactly zero coefficient by a finite
nonzero pivot with sign-bit construction. It preserved signed-zero division
results, but its additional branch also failed to demonstrate useful gains:

| Input | Prior median, ms | Rejected zero-division median, ms |
| --- | ---: | ---: |
| 512-row gapped | 0.767299 | 0.780624 |
| 512-row narrow band | 0.696837 | 0.726622 |
| 512-row diagonal | 0.614613 | 0.650309 |
| 256-row dense | 12.470296 | 12.478531 |

Both candidates and their temporary source modules were removed; neither was
installed or committed. These are failed experiments, not final performance
claims. Candidate tests initially assumed an extreme mixed-range substitution
would succeed; the frozen original also rejected it. The corrected parity test
requires identical errors for that case and successful bit-identical solves for
ordinary controls. No numerical range guard was relaxed.

### Retained Single-Score Pivot Selection

The original `max_by` comparator recomputed both candidate and incumbent
`abs(value) / row_scale` scores on every comparison. The retained change maps
each row to its score once and then compares those scores. It uses the exact
same division, `total_cmp`, and last-equal winner. No reciprocal multiplication,
approximate-zero rule, extra heap metadata or numerical threshold was introduced.
It stays inside the solver and does not couple Engine or operator contracts.

New tests preserve pivot selection for ties, signed zeros, subnormal inputs,
overflowed scores, deterministic finite bit patterns, row permutations and
negative pivots. Full factors and repeated solves match the original bits or
the same range-rejection errors. The existing cancellation/replay test now also
covers a gapped matrix. Profile tests cover phase labels, finite timing values,
identical solutions/residuals, input rejection and cancellation/fresh replay.

The serial full-factor comparison includes input validation, equilibration,
negative-zero state, pivot scoring, lazy tail bounds and elimination. Only the
input clone is outside the timer. It uses three warmup pairs and nine measured
AB/BA pairs, checking factor and permutation bits after each sample:

| Input | Prior median, ms | Single-score median, ms |
| --- | ---: | ---: |
| 512-row gapped | 0.690466 | 0.671981 |
| 512-row narrow band | 0.644789 | 0.615094 |
| 512-row diagonal | 0.556043 | 0.536536 |
| 256-row dense | 12.519395 | 12.491782 |

These are modest control improvements, not a claim of another large overall
speedup. Run `paired_pivot_score_factorization_cost` alone in release mode with
`--ignored --nocapture --test-threads=1` to repeat the bounded comparison.

### Paired Whole-Solve Result

Final executable SHA-256:
`14972c44357ba4b9e5609ca9390f76d35b5a0abff6327f41f7df3b61ddb2120c`.
The same Linux release toolchain and six `core/large` cases were compared to the
preceding lazy-tail baseline, with 31 adjacent AB/BA pairs per case and a fresh
process per sample. All 372 samples succeeded in approximately five seconds.
No owned compilation or other test overlapped sampling. Independent checks
confirmed sample counts, order, summary medians, RSS maxima and identical retained
numerical summaries across all 62 attempts per case. No attempts were removed or
retried. The unmodified 25% time/20% RSS gate passed. These timings include the new
phase reporting and its surrounding-profiler overhead, not just pivot selection.

| Case | Prior median, ms | Final median, ms | Time change | Peak RSS change |
| --- | ---: | ---: | ---: | ---: |
| `axial-bar-large` | 0.1271 | 0.1325 | +4.22% | -0.70% |
| `truss-roof-large` | 30.7704 | 28.5361 | -7.26% | +1.33% |
| `space-frame-large` | 5.2342 | 5.2592 | +0.48% | +1.37% |
| `plane-panel-large` | 13.4136 | 12.9471 | -3.48% | -1.20% |
| `plane-quad-panel-large` | 13.9640 | 13.6324 | -2.37% | +0.18% |
| `heat-plane-quad-large` | 2.6879 | 2.6788 | -0.34% | +1.69% |

The small axial and space-frame regressions are retained; the axial case does
not use this LU route and remains below the existing 1-ms timing floor. RSS is
again a process high-water mark, not proof of changed matrix storage. Sub-percent
changes are treated as approximately flat, not as significant speedups.

The final truss factor median is 26.452 ms, about 92.7% of its whole-solve median.
For the triangular panel, conversion is 3.084 ms, factorization 6.474 ms and initial
substitution 1.904 ms. The final quadrilateral panel shows a similar split. These
phase medians locate further work; independently aggregated medians and nested
parent totals must not be added together as though they were exclusive samples.
The raw paired and exploratory records remain ignored under
`tmp/dense-profile-20261120/`; the exploration files are explicitly not substituted
for paired baseline samples.

The final serial dense-suite rerun passed all 36 tests, including five opt-in
benchmarks. Its single-score controls again stayed below the frozen prior
factorization: gapped 0.692169 -> 0.660539 ms, banded 0.626847 -> 0.611047 ms,
diagonal 0.550523 -> 0.541355 ms, and dense 12.378560 -> 12.351219 ms. These
second-run observations are retained separately, not substituted into the first
control table or the paired campaign. The other four opt-in benchmarks compare
against older stages and their cumulative gains are not attributed to this turn.

Linux release general-partition regression passed 1169 tests in 53.80 seconds,
with 39 opt-in tests ignored and the same 44 separately partitioned material-search
tests filtered. Mac non-spectrum regression passed 946 tests, with 14 ignored
and 292 filtered. Solver and Benchmark strict library/binary/test Clippy passed,
as did formatting, documentation book/inventory, tensor structure/self-test and
the source/document line audit. This extends the existing verified claim only;
the tensor's aggregate blocked status and unrelated qualification gaps remain.

Linux release Benchmark package tests passed 85 unit tests (21 scale/opt-in tests
ignored), plus all four gate-artifact and three paired-sampling integration tests.
This includes the new real-report phase propagation check and parent/child
hotspot selection regressions; it is not a run of the ignored scale campaigns.

The temporary baseline binary was deleted after verification. Local raw reports
occupy about 544 KiB and remain ignored. Daily service PIDs and start times were
unchanged. No commit, push, installation or App/runtime replacement was performed.

## Independent Zero-Row Allocation Follow-Up

The next candidate addresses dense initialization rather than arithmetic.
`zero_matrix` now requests a separate safe zero-filled vector for each row,
instead of cloning a prototype zero row. Both forms already had independent
storage: this is not a correction for shared/aliased rows. The new expression
avoids asking for a prototype copy and lets the standard zero-allocation path
handle each row. Allocator/page behavior is platform-dependent; lazy page mapping
is not promised. There is no `unsafe`, retained matrix pool, allocator override,
new Engine/operator coupling or change to numerical guards. Dense storage remains
O(n^2), and the result keeps the same empty shape and positive-zero initialization.

`linear_dense_allocation_tests.rs` freezes the old conversion as a reference.
Tests cover independent mutable rows; explicit +/-0, subnormal, maximum finite,
infinite and NaN-payload entry bits; immutable sparse input; unchanged nonfinite
factorization rejection; repeated direct/prepared solves; and cancellation at
factorization or substitution followed by a fresh replay. Conversion preserves
stored nonfinite bits rather than silently normalizing them; factorization still
rejects those inputs.

### Bounded Allocation Controls

The Linux release control alternates old/new order for three warmup pairs and
nine measured pairs. Input preparation is outside the timer; matrix allocation
is inside it. Conversion-only samples compare every entry bit after timing.
Conversion-plus-factorization includes validation, equilibration and full LU;
repeated solve-bit checks occur after timing. This second mode prevents reporting
only an initialization saving whose work was deferred to the factorization.
The retained output is from a rerun after an earlier tool-output buffer was
unavailable, not a best-of selection. No timing assertion was added to CI.

| Input | Old conversion, ms | New conversion, ms | Old conversion + factor, ms | New conversion + factor, ms |
| --- | ---: | ---: | ---: | ---: |
| 128-row narrow band | 0.005100 | 0.005089 | 0.051607 | 0.051596 |
| 512-row narrow band | 0.048521 | 0.043201 | 0.733957 | 0.725522 |
| 968-row narrow band | 0.197321 | 0.196038 | 2.755833 | 2.692554 |
| 256-row dense | 0.062207 | 0.061185 | 12.899214 | 12.909203 |

The dense full-factor control is slightly slower (+0.08%); the 128-row control
is approximately flat. These are warmed allocator measurements, not cold-process
or universal allocation guarantees. Run
`paired_direct_zero_conversion_and_factorization_cost` alone with release mode,
`--ignored --nocapture --test-threads=1` to repeat this bounded control.

### Fresh-Process Whole-Solve Comparison

Baseline executable SHA-256:
`14972c44357ba4b9e5609ca9390f76d35b5a0abff6327f41f7df3b61ddb2120c`.
Current executable SHA-256:
`1934b25ab0b5f22c00016db90a4e22638b021dd74bbbff638b0080f03bfa08ad`.
Both use the same Linux x86_64 release toolchain and prior single-score/profile
changes. Only independent zero-row allocation differs in production source.
The same six `core/large` cases ran 31 adjacent AB/BA pairs each, with a fresh
process for every sample and no overlapping owned build or test. All 372 records
succeeded in approximately five seconds; none were discarded or retried.
Independent artifact checks confirmed pair order, counts, reported medians, RSS
maxima and identical retained numerical summaries across all 62 samples per case.
The unchanged 25% time/20% RSS gate passed.

| Case | Prior median, ms | Current median, ms | Time change | Peak RSS change |
| --- | ---: | ---: | ---: | ---: |
| `axial-bar-large` | 0.135354 | 0.152196 | +12.44% | -11.61% |
| `truss-roof-large` | 29.908465 | 29.647214 | -0.87% | +0.15% |
| `space-frame-large` | 5.502148 | 5.326399 | -3.19% | +0.27% |
| `plane-panel-large` | 13.828910 | 13.334662 | -3.57% | +1.33% |
| `plane-quad-panel-large` | 13.949446 | 13.622352 | -2.34% | +1.54% |
| `heat-plane-quad-large` | 2.638443 | 2.657949 | +0.74% | +1.13% |

The axial control does not use this LU route and is below the unchanged 1-ms
timing gate floor; its slower result is retained, not attributed to this change.
The truss and heat changes are approximately flat. The small planar improvements
are observations of this campaign, not a claim of a broadly significant speedup.
RSS is a process high-water mark, not a reduction of theoretical storage. As in
the earlier campaigns, numerical summaries are not a complete nodal-field dump.

Triangular-panel conversion fell from 3.191912 to 3.052901 ms; its factor median
fell from 7.111740 to 6.663108 ms. Quadrilateral conversion fell from 3.225174 to
3.111511 ms, with factorization 6.891136 to 6.721297 ms. These independently
aggregated stage medians must not be summed as an exact whole-case decomposition.
Together with the combined microbenchmark and complete solve, they do not show a
regression merely hidden by moving conversion work into factorization. The heat
conversion median, however, increased slightly (0.668455 -> 0.673845 ms).
The truss factor stage still occupies about 92.4% of the whole-solve median;
initialization alone cannot address that remaining hotspot.

Raw paired reports are disposable ignored files in
`tmp/dense-allocation-20261120/`. This is bounded allocation/conversion evidence,
not a new 1M-scale, installed-Agent, crash-recovery or physical qualification.

### Regression And Artifact Hygiene

Mac ARM64 non-spectrum regression passed 949 tests (15 ignored, 292 filtered).
Linux release general-partition regression passed 1172 tests in 58.26 seconds
(40 ignored, the same 44 material-search tests filtered). The new serial opt-in
allocation control also passed. These are explicit partitions, not a claim that
every solver test or ignored scale campaign ran. Benchmark regression passed
85 unit tests (21 ignored), four gate-artifact tests and three paired-sampling
integration tests. Solver library/test Clippy with `-D warnings`, formatting,
documentation book/inventory and source/document line-limit checks passed.

The new source and four regression/control names extend the same verified dense
performance claim. Tensor structure/command and self-test checks passed, retaining
0 structural gaps, 2 maturity gaps, 29 evidence-grade gaps and 23 P0 gaps; the
aggregate qualification status remains blocked. No unrelated claim was promoted.

The temporary remote baseline executable was deleted after verification. The
local raw reports occupy about 568 KiB and are Git-ignored. Daily Linux services
retain PIDs 2788/2790 and their November 15 start time. No installed App/runtime,
version, service deployment, Git index, commit or remote branch was changed.

The next [runtime FMA dispatch study](dense-fma-dispatch-performance-20261120.md)
uses this final executable as its baseline. It addresses per-element runtime
calls in the factor loop, with separate CPU-feature safety and fallback evidence.
