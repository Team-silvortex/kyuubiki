# Dense Conversion And Metadata Scan Performance

Date: 2026-11-20. Baseline: the four-entry FMA batching follow-up in
[the dense runtime-FMA report](dense-fma-dispatch-performance-20261120.md).

This is bounded dense-conversion and metadata-scan evidence, not 1M-scale,
installed-Agent, general conditioning or physical research qualification.
Dense/iterative thresholds, numerical tolerances, original-equation validation,
checkpoint order and the existing performance gates are unchanged.

## Cold Conversion Controls

The planar dense-conversion phase remained expensive after factor optimization.
Warm allocation microbenchmarks did not reproduce its fresh-process cost.
The new opt-in `fresh_process_conversion_cost` test launches a separate native
test process for each sample. No dense reference allocation precedes timing.
It times conversion and subsequent factorization separately, samples process
minor page faults around both, then verifies solve bits against the old two-pass
conversion. Small statistics calls are outside the timed phases; their overhead
is not part of the reported sum. No privileged `perf` access is required.

Three implementations are compared: independent zero rows followed by scatter
(production baseline), zero-and-fill one row at a time, and constructing rows
from zero intervals and stored entries. The last alternative checks column bounds
before resizing and retains duplicate/out-of-order last-write semantics.
Each of four fixtures has three warmup rounds and nine measured rounds, rotating
the order of all three implementations. All 144 fresh-process records are retained;
warmups are explicitly marked, not selectively discarded.

Linux x86_64, Ryzen 7 7735H, Rust 1.95.0, generic release target:

| Fixture | Two-pass conversion / total ms | Row-local conversion / total ms | Interval conversion / total ms |
| --- | ---: | ---: | ---: |
| 128-row banded | 0.096032 / 0.179810 | 0.096242 / 0.182255 | 0.067437 / 0.123904 |
| 512-row banded | 1.761505 / 2.625992 | 1.793576 / 2.453005 | 1.803434 / 2.458454 |
| 968-row banded | 4.738402 / 6.858145 | 4.780221 / 7.354044 | 4.689169 / 7.027155 |
| 256-row dense | 0.458558 / 3.769939 | 0.423111 / 3.762193 | 0.482704 / 3.748558 |

At 968 rows the conversion incurred 1841/1842/1841 median minor faults, followed
by 13 during factorization for each variant. Thus the variants do not materially
reduce page touching, and neither consistently improves total cost. This does
not establish that page faults explain all conversion latency. Phase medians
and sum medians are aggregated independently and need not add exactly.

Neither conversion alternative was adopted. They remain test-only diagnostic
controls, with bit-pattern and malformed-column regressions. Production
`sparse_to_dense` and `zero_matrix` are unchanged by this follow-up.

## Adopted Metadata Reduction

Previously factor preparation separately scanned finite values, computed each
row's maximum absolute coefficient, and searched for negative zero after exact
row scaling. The new pass uses the unsigned ordering of absolute binary64 bits:

- Clearing only the sign bit orders all finite magnitudes exactly, including
  subnormals and both zero signs; the maximum starts at positive zero.
- Infinity and every NaN payload sort at or above the positive-infinity bit
  pattern, so they remain rejected before any singular-row decision.
- The original bits independently identify negative zero.
- Successful exact equilibration preserves zero signs and rejects nonzero
  erasure, so these flags remain valid after scaling and still follow row pivots.

Shape validation still precedes all metadata work. The LU pivot, elimination,
substitution, refinement and original-equation gates are not changed. No new
production unsafe code, global CPU feature flag or allocator is introduced.
The pass is shared by the portable and CPU-guarded FMA factor paths.

A first candidate using an elementwise finite branch and floating-point maximum
was rejected despite passing the existing broad performance gate. Its full-case
medians regressed by 21.16% for triangles, 18.09% for quads and 21.48% for heat.
The 372 samples and binary digest are retained under the `scalar-` artifact prefix.
Passing a gate is not sufficient reason to keep a slower optimization.

New tests compare metadata bits to the previous scans, cover full finite exponent
ranges, signed/signaling NaN payloads, error precedence, exact scaling, row
permutation and full-factor/repeated-solve parity against the frozen reference.
Existing cancellation, range-loss and signed-zero elimination regressions remain.

The isolated warm scan control uses three warmups and 31 measured AB/BA pairs
per fixture, with reference comparisons outside timing. Representative medians:

| Fixture | Previous three scans, ms | Adopted scan, ms |
| --- | ---: | ---: |
| 512-row banded | 0.133092 | 0.096262 |
| 968-row diagonal | 0.532057 | 0.353900 |
| 968-row banded | 0.498253 | 0.342789 |
| 968-row dense | 0.788934 | 0.360943 |

All nine warm fixtures improved in this control, but this isolates metadata only,
not full factorization or cold allocation. The whole-binary measurements below
remain the end-to-end evidence.

## Whole-Solve Results

Baseline executable SHA-256:
`44578c98a89f9648df42f6590203d2c16663b0d153bea51ce324ea38efa86125`.
Adopted executable SHA-256:
`483012a1d3b1a8be7a0ed990496ba2c463da9dbc740f694dc0a2a9aff3619949`.

Six `core/large` cases each ran 31 adjacent AB/BA pairs in fresh processes on the
same Linux host, without overlapping owned compilation/tests. Independent
artifact checks verified 372 successful records, pair ordering, per-case counts,
reported medians/RSS maxima and identical retained numerical summaries. All
samples were retained. The unchanged 25% time/20% RSS gate passed.

| Case | Baseline median ms | Adopted median ms | Time change | Peak RSS change |
| --- | ---: | ---: | ---: | ---: |
| `axial-bar-large` | 0.134355 | 0.158320 | +17.84% | +11.44% |
| `truss-roof-large` | 9.298544 | 9.148890 | -1.61% | +6.82% |
| `space-frame-large` | 5.281589 | 5.013892 | -5.07% | +6.22% |
| `plane-panel-large` | 9.870937 | 9.372724 | -5.05% | +3.26% |
| `plane-quad-panel-large` | 10.254914 | 9.941120 | -3.06% | +3.04% |
| `heat-plane-quad-large` | 2.377090 | 2.210645 | -7.00% | +9.08% |

Triangle factorization fell from 3.232449 to 2.850366 ms, quad factorization from
3.192474 to 2.901072 ms, and heat factorization from 0.590838 to 0.481221 ms.
Conversion remains the leading reported phase for these cases. Independent phase
medians are not exact additive whole-solve decompositions.

RSS increased in this campaign; no memory saving is claimed. RSS is a whole-child
high-water mark, not the metadata allocation size. The axial control does not use
dense LU and remains below the existing 1-ms timing floor. Small whole-solve gains
on a shared host should not be generalized to all machines or workloads. Numerical
summary equality is not a full nodal-field dump; separate factor and solve bit
tests provide kernel parity evidence.

A second independent 31-pair campaign after the release regression suite retained
another 372 successful records, with the same artifact checks and unchanged gate.
No samples were pooled across campaigns or selected by their timing:

| Case | Confirmation baseline ms | Confirmation adopted ms | Time change | Peak RSS change |
| --- | ---: | ---: | ---: | ---: |
| `axial-bar-large` | 0.127572 | 0.148972 | +16.77% | +5.51% |
| `truss-roof-large` | 9.058177 | 9.053880 | -0.05% | +3.17% |
| `space-frame-large` | 5.065229 | 4.809364 | -5.05% | +3.04% |
| `plane-panel-large` | 9.752131 | 9.265921 | -4.99% | +2.31% |
| `plane-quad-panel-large` | 10.266815 | 9.751540 | -5.02% | +1.23% |
| `heat-plane-quad-large` | 2.327115 | 2.240541 | -3.72% | +4.66% |

The truss gain is not stable across the campaigns and is treated as approximately
flat. Planar and heat gains recur, but their magnitudes vary. Both campaigns retain
the unfavorable axial timing and increased process RSS rather than removing them.

## Validation And Limits

- Mac ARM64 Rust 1.88.0 non-spectrum regression partition: 961 passed, 19 ignored,
  292 filtered. Metadata boundary tests and strict solver library/test Clippy pass.
- Linux x86_64 Rust 1.95.0 release general partition: 1185 passed, 44 ignored,
  44 material-search tests filtered, in 56.65 seconds. The opt-in metadata control
  also passed; the earlier cold-conversion diagnostic passed all three tests.
- Linux strict Clippy is not clean: 46 unique existing diagnostics remain outside
  the four source/test files touched here. Structured output is retained; no
  blanket suppression or unrelated lint rewrite was added.
- Formatting, diff whitespace, documentation book/inventory, line limits and
  tensor structure/command/self-tests passed. The existing verified dense claim
  is extended without changing maturity: 0 structural gaps, 2 maturity gaps,
  29 evidence-grade gaps, 23 P0 gaps and aggregate blocked status remain.

This does not establish Mac performance gains, old non-FMA x86 or Windows runtime
performance, full material-search regression coverage or production Agent recovery.
The adopted path is safe Rust and preserves the portable implementation; platform
testing is not replaced by that design property.

## Reproduction And Artifacts

```sh
cargo test --release --locked --offline --manifest-path workers/rust/Cargo.toml \
  -p kyuubiki-solver --lib fresh_process_conversion_cost \
  -- --ignored --nocapture --test-threads=1
cargo test --release --locked --offline --manifest-path workers/rust/Cargo.toml \
  -p kyuubiki-solver --lib paired_fused_metadata_cost \
  -- --ignored --nocapture --test-threads=1
```

Run each timing control alone. The conversion worker selector is test-only and
does not configure production solver behavior. The general benchmark's
`--paired-baseline-executable`, `--case-isolation process` and `--repeat 31` options
provide the whole-solve comparison; use the unchanged thresholds listed above.
Ignored raw controls and paired artifacts are under `tmp/dense-conversion-20261120/`
and occupy approximately 2 MiB locally, including the rejected candidate and lint
diagnostics. The temporary baseline executable is removed after verification.
The report records paths relative to the repository, not local account directories.
Daily Linux service PIDs and their November 15 start times remain unchanged. No
commit, push, version bump, App/runtime installation, kernel setting change or
model API call occurred.
