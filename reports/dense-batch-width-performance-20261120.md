# Dense FMA Batch Width Performance

Date: 2026-11-20. Follow-up to the
[triangular substitution study](triangular-substitution-performance-20261120.md).

This is bounded FMA batch-width performance evidence, not 1M-scale,
installed-Agent, physical research, arbitrary-precision or durable restart qualification.

## Retained Change

The runtime-checked x86_64 FMA factorization now handles eight independent active
tail entries per batch, followed by a four-entry batch when needed and zero to
three scalar entries. Arithmetic remains explicit in the inlined FMA context.
A private inline helper shares only finite-result validation, commit, negative-zero
tracking and ordered scalar replay on failure. It adds no heap scratch storage.

Each finite batch is committed together. A nonfinite batch is still untouched
before scalar replay, which preserves the first error, earlier partial writes,
negative-zero state and untouched later values. The expression for each result
is the same `mul_add`; no summation reassociation, tolerance change or approximate
zero threshold was introduced. Equilibration, pivot selection, active-tail bounds,
original-equation checks and cancellation checkpoints are unchanged.

The existing CPU detection remains mandatory. Non-x86 and x86 without detected
FMA still use scalar production updates. No new production `unsafe`, intrinsic,
unchecked memory access, global CPU flag, storage layout or Engine/operator
contract was added. Mac functional checks do not qualify Mac performance gains.

## Rejected Candidates

1. Replacing the existing four-result short-circuit classifications with eager
   Boolean combinations slowed the isolated kernel approximately 6%-9%. Whole
   solves did not improve consistently; truss was about 1.5% slower. Rejected.
2. Eight-entry batches with a purely scalar remainder improved long-row controls
   about 11%-12%, but triangle solves regressed 2.6% and 3.7% in two complete
   campaigns. This left four-to-seven entries scalar where the old version could
   still perform a four-entry batch. Rejected rather than accepted on microbenchmarks.
3. An eight-plus-four implementation using `array::from_fn` inside a generic
   arithmetic helper passed functional tests but failed the unchanged performance
   gate: truss +208.9%, triangles +34.6%, quads +32.0%. Release disassembly showed
   eight calls to a separately compiled `Wrapped::call_mut` closure in the main
   batch and four in the remainder. The closure contained another indirect jump;
   the main batch no longer contained the previous vector FMA operations.

The retained implementation uses explicit arithmetic arrays and shares only the
commit logic. Its inspected release factor function contains two `vfmadd213pd`
instructions in the main batch and no `Wrapped::call_mut` calls. This is evidence
for this Rust 1.95.0 build, not a general prohibition on closures or `from_fn`.
An enclosing `inline(always)` annotation was not sufficient to make that candidate
equivalent in generated code. The failed gate and rejected disassembly are retained.

## Correctness And Kernel Controls

Three new tests compare against a frozen four-entry implementation under the same
runtime-checked FMA context. They check exact result bits, errors and state for
finite exponent/sign boundaries, negative zero in every lane, deterministic random
finite patterns, each first-overflow position and untouched suffixes. Existing
batch tests cover active endpoints, all small remainders, underflow-created negative
zero, scaled/permuted full factors and repeated solves. Existing dispatch tests
retain portable/reference parity and cancellation/fresh-replay checkpoint traces.

These checks concern returned values, committed state and errors in Rust's ordinary
floating-point environment, not external FP trap/status side-effect equivalence.
As before, temporary values after the first failing lane can be computed before
the ordered replay rejects that lane.

The opt-in control compares the frozen four-entry kernel with production across
25 lengths, including 1..17 boundaries, every remainder at 128..135, and lengths
512/516/519/968. Two coefficient strides give 50 configurations. Each has three
warmups and 31 alternating AB/BA pairs, with 128 independently initialized row
updates per sample. Input setup and result-bit/state checks are outside timing.

Two complete runs were retained. In the confirmation, lengths 128..968 were
approximately 18%-25% faster. The first run had one adverse 132-entry/stride-8
measurement (+20.1%); it remains in the record, and its cause is not established.
Very short rows can still be slower by approximately 1.65 ns in these controls;
8..17-entry results range from small gains to small losses. There is no universal
short-row speedup claim or machine-dependent CI assertion on these timings.

## Complete Solve Measurements

Linux x86_64 Ryzen 7 7735H, Rust 1.95.0, generic release target. Every campaign
uses six `core/large` cases and 31 adjacent AB/BA pairs per case, with a fresh
sample process for each side. Owned builds/tests did not overlap measurements;
daily services remained running. Time/RSS gates stayed at 25%/20%, with the existing
1-ms baseline timing floor. No samples were excluded.

Baseline executable SHA-256:
`de8d76d097214ed71c80e5519227bc3aa6606530d5621bce8ae77de8bd815195`.
Final executable SHA-256:
`153717a89d2da65996858859ccc8e31a977363d1dce4d49bc393e66f70ae7eef`.

| Case | First final run, time change | Confirmation baseline ms | Confirmation current ms | Confirmation time change |
| --- | ---: | ---: | ---: | ---: |
| `axial-bar-large` | +4.80% | 0.148573 | 0.130851 | -11.93% |
| `truss-roof-large` | -12.70% | 8.983376 | 7.746635 | -13.77% |
| `space-frame-large` | +0.23% | 4.452681 | 4.430651 | -0.49% |
| `plane-panel-large` | +0.48% | 8.909470 | 8.498161 | -4.62% |
| `plane-quad-panel-large` | -0.06% | 9.175782 | 9.082800 | -1.01% |
| `heat-plane-quad-large` | -0.85% | 2.009055 | 1.987816 | -1.06% |

Both final gates passed. Truss is the repeatable complete-solve gain; its
confirmation factor phase fell from 7.115350 to 5.766263 ms (about 19%). Other
cases do not establish a general speedup. The axial control does not exercise
dense LU and is below the time floor. Planar conversion remains around 3 ms.
Phase medians are independently aggregated and need not sum to the whole median.
Peak RSS changes were small, including increases up to about 2.34% in confirmation;
no allocation or memory-complexity improvement is claimed.

Across all six campaigns, 2232 successful sample records were independently checked
for pair counts/order, exact retained numerical-summary equality, median
reconstruction and maximum-RSS reconstruction. The final implementation accounts
for 744 records. Numerical success does not mean the rejected closure candidate
passed its performance gate. Summaries are not full nodal-field dumps; separate
factor/kernel bit tests provide the numerical parity controls.

## Validation And Artifacts

- Mac ARM64 non-spectrum solver partition: 969 passed, 21 ignored, 292 filtered.
  Strict solver library/test Clippy passed.
- Linux x86_64 release general partition: 1193 passed, 46 ignored, 44 separately
  partitioned material-search tests filtered, in 54.93 seconds.
- Mac benchmark regression: 86 unit tests passed (21 ignored), four gate-artifact
  tests and three paired-process integration tests passed.
- Linux strict solver Clippy still fails with the same 46 unique existing
  diagnostics. Comparing diagnostic code, path and line against the preceding
  report found no additions/removals and none in the two code files changed here.
  No global lint suppression was added.
- Formatting, whitespace, 800/2000 source/document line limits, documentation
  book/inventory and tensor structure/command/self-tests passed. The existing
  verified evidence entry was extended without promoting overall qualification:
  0 structural gaps, 2 maturity gaps, 29 evidence-grade gaps, 23 P0 gaps and blocked
  aggregate status remain unchanged.

Raw records are Git-ignored under `tmp/dense-batch-checks-20261120/`. Unprefixed
files identify the eager-classification candidate; `eight-` and `eight-confirm-`
identify the scalar-remainder experiment; `hybrid-` identifies the rejected
closure construction; `explicit-` and `final-` identify the retained code. Two
small function disassemblies retain the code-generation evidence without another
release archive. The previous and current test implementations are not additional
production backends.
The owned baseline executable was deleted after verification. The retained records
occupy approximately 4 MiB per machine. Daily deployment/Agent service PIDs and
their November 15 start times were unchanged.

```sh
cargo test --release --locked --offline --manifest-path workers/rust/Cargo.toml \
  -p kyuubiki-solver --lib paired_batch_classification_cost \
  -- --ignored --nocapture --test-threads=1
```

Run the control alone. No installed App/runtime, daily service configuration,
version, Git index, commit or remote branch was changed. No model API or kernel
configuration change was used. Windows, old non-FMA x86 execution and Mac timing
are not qualified by this bounded Linux performance result.
