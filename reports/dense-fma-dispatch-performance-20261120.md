# Dense LU Runtime FMA Dispatch

Date: November 20, 2026. Package metadata: 3.7.8, unchanged.
This follows the [zero-row allocation study](dense-zero-elimination-performance-20261120.md#independent-zero-row-allocation-follow-up).
Its baseline already contains the preceding zero-multiplier, signed-zero row
state, lazy tail, single-score pivot, allocation and detailed-timing changes.
Existing Agent recovery/store work is separate and was not staged or overwritten.

## Located Cost And Implementation

The preceding truss run spent about 92.4% of its whole-solve median in dense
factorization. Linux `perf` counters were unavailable to the test account
(`perf_event_paranoid=4`); no kernel setting or service permission was changed.
Static disassembly and bounded paired runs were used instead, not a claimed
hardware-counter profile.

The generic x86_64 release binary's LU loop calls through a GOT entry at
`0x479558`. Its relocation targets `fma` at `0x464c70`, a compiler-builtins
wrapper that performs another indirect function call. This was observed in the
baseline executable below, not inferred from source `mul_add` alone.

`DenseLu::factor` now tests x86_64 FMA availability once at entry. When available,
it calls a private `#[target_feature(enable = "fma")]` wrapper; otherwise it uses
the portable path. Both compile the same inline `factor_impl` and elimination
body. No coefficient order, pivot rule, arithmetic expression, tolerance,
refinement, original-equation check or cancellation checkpoint changed.
The fallback and other architectures keep the ordinary compilation target.
No global CPU-specific build flag, handwritten assembly or pointer arithmetic
was added. This is not a SIMD/blocking algorithm rewrite.

The sole new production `unsafe` block calls the private feature-specific wrapper
only after runtime detection. Its body uses safe Rust matrix indexing. Executing
unsupported target features is undefined behavior, so the guard is a required
safety boundary, not a performance preference. Rust lists FMA as implying AVX.
See the [target-feature contract](https://doc.rust-lang.org/reference/attributes/codegen.html#the-target_feature-attribute)
and [standard runtime detector](https://doc.rust-lang.org/std/macro.is_x86_feature_detected.html).

Disassembly of the new specialized function shows scalar `vfmadd213sd` and
`vfmadd231sd` instructions in the elimination loops. The generic entry's inline
fallback contains no FMA instructions in this build. The executable grew from
5,818,104 to 5,825,016 bytes (+6,912 bytes). Matrix storage, public protocols and
Engine/operator ownership are unchanged; dense memory remains O(n^2).

## Correctness Controls

`linear_dense_dispatch_tests.rs` adds the following checks:

- Dispatched and explicitly called portable factors match every factor bit,
  permutation and repeated solve, also compared against the frozen original
  factorization. Fixtures include empty/single-row, diagonal, narrow-band,
  gapped and dense matrices, reversed rows and binary scales -960/0/960.
- Invalid shape, singular/nonfinite data, subnormal inputs, underflow creation
  and mixed extreme ranges retain the same success or rejection behavior.
- Cancellation at multiple factor steps and initial substitution retains the
  same error and checkpoint sequence; a fresh replay is not poisoned.
- Hardware/portable tail comparisons cover both signed zeros, minimum subnormal,
  minimum normal and maximum finite values, deterministic finite bit patterns,
  valid conservative/exact zero-state flags and partial writes on overflow.
  The hardware test checks CPU support before calling its specialized helper.

On the Linux test host, `runtime_fma_available=true`; all five new tests,
including the opt-in cost control, passed. The hardware-only test would report
that it was not exercised on an unsupported CPU. Calling the portable body on
this host tests fallback arithmetic, but is not an old-CPU startup qualification.
No non-FMA x86 host/emulator was available, and Windows execution was not tested.
Mac ARM64 exercises the normal non-x86 dispatch path, not x86 feature detection.

### Serial Full-Factor Controls

Three warmup pairs precede nine measured pairs, alternating old/new order.
Input cloning is outside timing; validation, equilibration, pivoting, zero-state
tracking and complete factorization are inside. Factor/permutation and repeated
solve comparisons run after timing. Fixtures include signed zeros, including
the diagonal control. There are no machine-dependent unit-test timing assertions.

| Input | Portable median, ms | Dispatched median, ms |
| --- | ---: | ---: |
| 512-row gapped | 1.010510 | 0.754559 |
| 512-row narrow band | 1.016822 | 0.761963 |
| 512-row diagonal | 0.854961 | 0.617455 |
| 256-row dense | 13.747818 | 7.540113 |

These compare the same shared algorithm under two compilation contexts, not
separate numerical implementations or an old compiler against a new compiler.
They are warmed controls, distinct from the following process-isolated campaign.

## Paired Whole-Solve Result

Both binaries were built with the same Linux x86_64 Rust 1.95.0 release toolchain,
`--locked --offline`, four build jobs and the default generic compilation target.
Host: the lab Ryzen 7 7735H. No owned compilation or test overlapped measurement;
daily services remained running.

Baseline executable SHA-256:
`1934b25ab0b5f22c00016db90a4e22638b021dd74bbbff638b0080f03bfa08ad`.
Current executable SHA-256:
`e4eb7c6a59b6532054bf978e7c48dbd66f95ae47b546d1fa97e5d5c03ba7064d`.

The native harness ran six `core/large` cases with 31 adjacent AB/BA pairs each
and a fresh child process per sample. All 372 records succeeded in approximately
five seconds; none were discarded or retried. Independent JSON checks verified
pair ordering/counts, aggregate medians/RSS maxima and identical retained numerical
summaries across all 62 samples per case. The unchanged 25% time/20% RSS gate
passed. These summaries are not a full nodal-field dump; factor/solve-bit tests
provide the separate kernel parity evidence.

| Case | Prior median, ms | Current median, ms | Time change | Peak RSS change |
| --- | ---: | ---: | ---: | ---: |
| `axial-bar-large` | 0.120561 | 0.136291 | +13.05% | -19.50% |
| `truss-roof-large` | 29.243584 | 17.221994 | -41.11% | -4.67% |
| `space-frame-large` | 5.386099 | 5.236943 | -2.77% | -6.27% |
| `plane-panel-large` | 13.177585 | 11.029530 | -16.30% | -5.21% |
| `plane-quad-panel-large` | 13.429657 | 11.221727 | -16.44% | -2.98% |
| `heat-plane-quad-large` | 2.528985 | 2.351515 | -7.02% | -3.61% |

The non-LU axial control became slower; it remains below the unchanged 1-ms
timing floor and is not attributed to this optimization. The small space-frame
change is not treated as a general speedup guarantee. RSS is a whole-process
high-water mark; no storage or allocation reduction is claimed from these values.

Truss factorization fell from 27.103616 to 14.961894 ms and still occupies about
86.9% of the whole-solve median. Triangle/quad factor medians fell from
6.391144/6.430720 to 4.351647/4.302432 ms. Heat factorization fell from 0.867812
to 0.643633 ms; dense conversion is now its largest reported stage (0.669 ms).
Stage medians are independently aggregated and must not be summed as an exact
whole-solve decomposition.

To repeat the bounded control, run the release solver test
`paired_runtime_fma_factorization_cost` alone with
`--ignored --nocapture --test-threads=1`. For whole-case measurements, use the
same native paired baseline-executable harness documented in
[testing and CI](../docs/testing-and-ci.md), with `--matrix core --profile large`,
`--repeat 31`, process isolation and the unchanged gates above.

This is bounded runtime-FMA dense-factor evidence, not 1M-scale,
installed-Agent, arbitrary-precision, crash-recovery or physical qualification.

## Validation Boundaries

Mac ARM64 Rust 1.88.0 non-spectrum regression passed 952 tests (16 ignored,
292 filtered). Strict library/test Clippy passed on Mac. Linux release Benchmark
regression passed 85 unit tests (21 ignored), four gate-artifact tests and three
paired-sampling integration tests.

Linux Rust 1.95.0 full library/test Clippy with `-D warnings` did **not** pass.
Structured output has 46 unique diagnostics outside this turn's two source files,
including collapsible-if/range-loop/constant-assertion style lints. No diagnostic
points to `linear_dense.rs` or `linear_dense_dispatch_tests.rs`. They were not
globally suppressed, and unrelated files were not rewritten to hide this result.
This check is separate from successful release execution and is retained under
ignored `tmp/dense-fma-dispatch-20261120/clippy.jsonl` for follow-up.

The final Linux release general-partition run passed 1176 tests in 53.87 seconds
(41 ignored, 44 separately partitioned material-search tests filtered). It
includes the expanded hardware signed-zero and partial-write boundary checks.
The final Mac non-spectrum rerun retained 952 passes. These are named partitions,
not a claim that every ignored scale or platform campaign was executed.
Formatting, documentation book/inventory, tensor structure/command/self-test and
the source/document line-limit audit passed.

This extends the same verified dense performance claim, without promoting
unrelated readiness: 0 structural gaps, 2 maturity gaps, 29 evidence-grade gaps,
23 P0 gaps and the aggregate blocked qualification status remain unchanged.

The temporary remote baseline executable was deleted after verification. Local
paired reports plus the Clippy diagnostic occupy about 808 KiB and are Git-ignored.
Linux daily service PIDs 2788/2790 and their November 15 start time were unchanged.
No installed App/runtime, version, service configuration, Git index, commit or
remote branch was changed. No model API was used.

## Four-Entry Batching Follow-Up

The next measured change reduces per-entry control overhead inside the existing
checked x86_64 FMA path. Four independent `mul_add` results are evaluated into a
fixed local array. Only an entirely finite group is copied back together. If any
result is nonfinite, the still-unmodified group is replayed through the scalar
kernel, preserving the first failing value, earlier partial writes and negative-
zero metadata; later entries remain untouched. The final zero-to-three entries
use scalar updates. Zero-multiplier and inactive-suffix rules are unchanged.

Evaluation can compute later temporary values before rejecting the first failing
lane. Tests establish returned errors, committed values and metadata under the
ordinary Rust floating-point environment, not external FP trap/status side-effect
equivalence. No rounding tolerance, range guard, original-equation validation,
equilibration, pivot selection or cancellation checkpoint was weakened.

A private const-generic switch keeps the same factorization flow with either
scalar or batched active-tail updates. Only the already CPU-guarded FMA wrapper
selects batching in production. Non-x86 targets and x86 without detected FMA retain
scalar updates. The earlier CPU safety boundary is unchanged; no new production
`unsafe`, intrinsic, unchecked memory operation, heap scratch or global build flag
was added. The compiler emits a four-lane `vfmadd213pd` instruction in the release
factor kernel, confirmed by disassembly rather than assumed from source grouping.
Binary size changed from 5,825,016 to 5,815,400 bytes; this build-layout difference
is not claimed as a general size reduction or an algorithmic memory improvement.

### Incremental Controls

The new `linear_dense_batch_tests.rs` checks every lane failure for lengths 1..19,
zero-to-three-entry remainders, all active-tail endpoints of selected lengths,
both zero signs, subnormal/maximum values and conservative/exact zero-state flags.
It explicitly checks negative zeros created across batch boundaries and retained
through an inactive suffix. Complete scaled/permuted factors and repeated solves
match both the scalar FMA mode and the original frozen factorization. The earlier
dispatch tests also compare the newly selected path's cancellation/replay trace,
rejections and hardware-tail partial writes against the portable scalar path.

The Linux serial control invokes two modes with the same runtime-checked FMA
feature, sharing validation/pivot flow but selecting scalar or grouped updates.
It uses three warmup pairs and nine measured AB/BA pairs. Input cloning is outside
timing; validation, equilibration and full factorization are inside. Factor bits,
permutations and repeated solves are checked after each timed operation.

| Input | Scalar FMA median, ms | Batched FMA median, ms |
| --- | ---: | ---: |
| 512-row gapped | 0.810708 | 0.785129 |
| 512-row narrow band | 0.828251 | 0.816138 |
| 512-row diagonal | 0.640465 | 0.644693 |
| 256-row dense | 9.466026 | 3.373999 |

The diagonal control is slightly slower (+0.66%), retained as approximately flat.
The matrix fixtures include signed zeros. These controls use the current shared
implementation under equal ISA settings, not the earlier non-FMA runtime-call
path. The separate whole-binary comparison below uses the actual preceding
release executable. Run `paired_batched_fma_factorization_cost` alone in release
mode with `--ignored --nocapture --test-threads=1` to reproduce the bounded control.

### Paired Whole-Solve Comparison

Baseline executable SHA-256:
`e4eb7c6a59b6532054bf978e7c48dbd66f95ae47b546d1fa97e5d5c03ba7064d`.
Current executable SHA-256:
`44578c98a89f9648df42f6590203d2c16663b0d153bea51ce324ea38efa86125`.
Same Linux host, release toolchain, generic compilation target, workload/gates
and fresh-process sampling policy as above. Six `core/large` cases each ran 31
adjacent AB/BA pairs, without overlapping owned compilation/tests. All 372 records
succeeded in approximately four seconds; none were removed or retried. Independent
checks confirmed order/counts, medians/RSS maxima and identical retained numerical
summaries across all 62 samples per case. The unchanged 25% time/20% RSS gate passed.

| Case | Scalar FMA median, ms | Batched FMA median, ms | Time change | Peak RSS change |
| --- | ---: | ---: | ---: | ---: |
| `axial-bar-large` | 0.121009 | 0.135257 | +11.77% | -17.07% |
| `truss-roof-large` | 17.533854 | 9.356220 | -46.64% | -6.89% |
| `space-frame-large` | 4.842752 | 5.063290 | +4.55% | -5.68% |
| `plane-panel-large` | 10.976642 | 9.835358 | -10.40% | -4.05% |
| `plane-quad-panel-large` | 11.234029 | 10.289028 | -8.41% | -3.06% |
| `heat-plane-quad-large` | 2.355236 | 2.279020 | -3.24% | -6.14% |

The space-frame slowdown is real in this campaign's recorded medians and is not
removed or assumed to be harmless noise. It remains inside the unchanged gate;
further profiling is needed before attributing it to a specific stage. The axial
control does not use the optimized LU path and remains below the existing 1-ms
timing floor. RSS changes are whole-process high-water marks, not storage savings.
Summary equality is not a complete nodal-field dump; independent factor/solve
bit tests remain the kernel correctness evidence.

Truss factorization fell from 15.186945 to 7.271747 ms, still about 77.7% of its
whole-solve median. Triangle/quad factorization fell from 4.319440/4.354286 to
3.197834/3.241285 ms. Quadrilateral conversion is now its largest reported stage
(3.257 ms), narrowly ahead of factorization; heat conversion also remains the
largest stage. These independently aggregated medians are not exact additive
whole-case decompositions. The results do not qualify 1M-scale or installed-Agent
performance, and improvements are not guaranteed across every operator family.

### Validation And Scope

All five new Linux tests, including the serial opt-in control, passed with FMA
reported available. The final Linux release general partition passed 1180 tests
in 55.64 seconds (42 ignored, the same 44 material-search tests filtered). Mac
ARM64 passed 38 dense non-benchmark tests and the 956-test non-spectrum partition
(17 ignored, 292 filtered). Mac also exercises the batching helper's numerical
semantics in tests, but its production route remains scalar; no Mac performance
gain is claimed. Old non-FMA x86 hardware and Windows remain untested here.

Linux Benchmark tests passed 85 unit tests (21 ignored), four gate-artifact tests
and three paired-sampling tests. Mac strict Clippy passed. Linux Rust 1.95.0 strict
Clippy still reports the same 46 unique out-of-scope diagnostics; none points to
the three source/test files changed by this follow-up. No suppression was added.
Raw paired samples and the structured lint diagnostic are ignored under
`tmp/dense-batched-fma-20261120/`, occupying about 808 KiB.

Formatting, documentation book/inventory, source/document line audit and tensor
structure/command/self-test checks passed. The same verified dense performance
claim is extended, without changing aggregate qualification: 0 structural gaps,
2 maturity gaps, 29 evidence-grade gaps, 23 P0 gaps and blocked status remain.
The temporary baseline binary was removed after verification; daily Linux service
PIDs and November 15 start times are unchanged. No commit, push, version change,
App/runtime installation, service configuration change or model API call occurred.
