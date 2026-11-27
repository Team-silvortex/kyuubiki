# Dense Pivot Reduction Performance

Date: 2026-11-20. Follow-up to the rejected
[input-metadata experiment](dense-input-metadata-performance-20261120.md).
Starting checkout: `fc3b6a10`. Package metadata and installed runtimes were unchanged.

This is bounded pivot-selection performance evidence, not 1M-scale,
installed-Agent, physical research or durable restart qualification.

## Retained Change And Numerical Boundary

Dense LU now selects a pivot with an explicit inlined scan. When the current
best score is strictly positive, a coefficient equal to either sign of zero
cannot win, so its division and score comparison are skipped. No matrix entry
is modified during selection and no heap state or density heuristic is added.

The preconditions already enforced by factorization matter: matrix coefficients
are finite, row scales are finite and strictly positive, and equilibration
normalizes extreme scales without erasing nonzero coefficients. Thus scores are
nonnegative, possibly positive infinity. A zero coefficient divided by such a
scale is positive zero and cannot beat a positive incumbent. If the incumbent
is zero, division and `total_cmp` still run; equal candidates still replace the
incumbent, preserving the preceding implementation's last-equal winner.

Nonzero coefficients, including subnormals whose scores underflow to zero, keep
the exact original division and comparison. There is no reciprocal multiplication,
approximate zero, reordered elimination arithmetic or relaxed pivot threshold.
Input rejection, row scaling, pivot swaps, FMA updates, original-equation checks,
and cancellation checkpoints remain unchanged. No new production `unsafe`, CPU
requirement, global cache, Engine/operator coupling or public contract was added.
The evidence concerns returned results/errors, not external floating-point status
or trap side effects.

Three new tests compare selection with the frozen preceding single-score iterator
reduction. They cover suffix bounds, consumed rows, last ties, signed zeros,
adjacent values around one, finite extremes, score overflow/underflow, and row
reversal. Existing deterministic bit-pattern, full-factor/permutation,
scaled-system, repeated-RHS and cancellation/fresh-replay comparisons remain active.

## Rejected Variants

The first explicit scan retained all divisions and used `inline(always)`. Its
first complete campaign showed truss +2.68%, space frame +5.76%, triangle +0.46%,
quad -0.61% and heat -0.96%. Removing the iterator reduction alone did not establish
a useful complete-solve gain, so that variant was not retained.

After adding the exact-zero shortcut, a further `inline(never)` variant tested
whether isolating selection from the large FMA function helped. It did not:
truss regressed 6.81% despite gains in the planar controls. That attribute change
was reverted. These experiments constrain implementation choices; they do not
establish register pressure or cache layout as the specific cause.

The final inspected release FMA function contains two vector `vfmadd213pd`
instructions and no `Iterator::reduce` or `Wrapped::call_mut` calls. This is
code-generation evidence for this build, not a promise for all Rust/CPU versions.

## Complete Solve Measurements

Linux x86_64 Ryzen 7 7735H, Rust 1.95.0, generic release target. Each campaign used
six `core/large` cases, 31 adjacent AB/BA pairs per case, and fresh sample
processes. Owned builds and tests did not overlap timed complete campaigns.
Daily services remained running. No sample was removed. The existing 25% median
time / 20% peak-RSS gates and 1-ms baseline timing floor were unchanged.

Baseline SHA-256:
`153717a89d2da65996858859ccc8e31a977363d1dce4d49bc393e66f70ae7eef`.
Retained executable SHA-256, identical across its three complete campaigns:
`b318f4840e814125f9ee9ca1c89878acfef05fb9f9c4cf15427017a033542a24`.

| Case | First retained change | Second retained change | Final baseline ms | Final current ms | Final change |
| --- | ---: | ---: | ---: | ---: | ---: |
| `axial-bar-large` | +2.16% | -6.19% | 0.155413 | 0.151114 | -2.77% |
| `truss-roof-large` | +0.76% | +2.17% | 8.001090 | 7.997362 | -0.05% |
| `space-frame-large` | -0.69% | -4.19% | 4.317375 | 4.280897 | -0.84% |
| `plane-panel-large` | -1.61% | -6.45% | 8.596278 | 8.458118 | -1.61% |
| `plane-quad-panel-large` | -4.44% | -3.38% | 8.993374 | 8.851127 | -1.58% |
| `heat-plane-quad-large` | -4.22% | +1.45% | 2.055915 | 1.968731 | -4.24% |

Planar cases improved in all three retained campaigns. Truss is not a speedup:
two runs were slightly worse, while the final whole median was essentially flat.
Heat's total gain did not repeat uniformly. Axial is below the timing floor and
does not exercise dense LU; its fluctuations are not attributed to this change.
The implementation is retained as a bounded planar improvement with these
limitations, not merely because a broad regression gate passed.

Final factor-phase medians fell 5.67% for triangles, 5.88% for quads and 12.62%
for heat. Truss factorization instead rose 1.46%. Phase medians are independently
aggregated and need not sum to the whole median. Conversion still costs roughly
3 ms in the planar cases. Final whole-process peak RSS increased 4.10%-10.48%
across cases, below the unchanged memory gate; no memory saving is claimed.

Across five complete campaigns, 1860 successful sample records were independently
checked for pair counts/order, identical retained numerical summaries, medians
and maximum-RSS reconstruction. The retained implementation accounts for 1116
records. Summaries are not complete nodal-field dumps; separate factor/solve
bit tests provide the numerical parity controls.

## Isolated Scan Control

The opt-in control uses 16 configurations: sizes 8, 64, 256 and 968, each with
diagonal, banded, gapped and dense inputs. Rows are rotated to vary pivot winners.
Each configuration has three warmup pairs and 31 measured AB/BA pairs. It compares
all pivot suffixes against the frozen iterator implementation; timed batches check
winner checksums, while each winner is also checked individually outside timing.
Setup and row-scale construction are outside timing. The test uses the same
runtime-checked FMA compilation context on supported x86_64, otherwise portable code.

A preliminary control lacked a per-repetition input barrier. It is retained as
`control.log` but is not used to claim isolated gains. The final control adds
`black_box` to both input references on every repetition to prevent loop-invariant
hoisting across repeated scans. These controls measure selection only, not complete
factorization; their clock values are not CI correctness assertions.

The final control's 1088 records passed independent count and AB/BA-order
verification. All 16 configurations had lower medians; 256/968-row scans improved
approximately 6%-10.5%, including dense controls. These are batched scan costs,
not factorization speedups. Small-input percentage gains are not extrapolated to
short complete solves, and the preliminary control is not mixed into this summary.

```sh
cargo test --release --locked --offline --manifest-path workers/rust/Cargo.toml \
  -p kyuubiki-solver --lib paired_direct_pivot_reduction_cost \
  -- --ignored --nocapture --test-threads=1
```

## Artifacts And Scope

Mac ARM64 non-spectrum solver regression: 972 passed, 22 ignored, 292 filtered.
Linux x86_64 release general partition: 1196 passed, 47 ignored, 44 separately
partitioned material-search tests filtered, in 53.39 seconds. The three new
functional tests and the new opt-in timing control account for the count changes.
Final Mac benchmark regression passed 86 unit tests (21 ignored), four artifact
tests and three paired-process integration tests. Strict Mac solver Clippy passed.

Linux strict Clippy still fails with the same 46 unique existing diagnostics.
Comparison of diagnostic code, file and line with the preceding experiment found
no additions or removals. No lint suppression or gate change was introduced.
Formatting, whitespace, documentation book/inventory, 800/2000 source/document
line limits, tensor structure/command and tensor self-tests passed. The evidence
entry was extended without promoting aggregate qualification: 0 structural gaps,
2 maturity gaps, 29 evidence-grade gaps, 23 P0 gaps, and blocked overall status.

Raw records are ignored under `tmp/dense-pivot-reduction-20261120/`.
Unprefixed paired records identify the direct-only candidate; `zero-`, `confirm-`
and `final-` identify the retained implementation. `isolated-` identifies the
rejected non-inlined variant. Small source diffs and disassemblies retain the
negative experiments without shipping another backend.
The temporary baseline executable was removed after verification. Retained
records occupy less than 4 MiB per machine. Daily deployment/Agent process
identities and their November 15 start times remained unchanged.

No App/runtime installation, version bump, daily service restart, model API,
kernel permission change, Git index, commit or push was performed. Windows,
old non-FMA x86 hardware and Mac timing are not qualified by this Linux result.
