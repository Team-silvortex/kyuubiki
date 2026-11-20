# Dense Storage Lifecycle Performance

Date: 2026-11-20. Follow-up to the
[cold conversion and metadata study](dense-conversion-metadata-performance-20261120.md).

This is bounded storage-lifecycle diagnostic evidence, not a new solver speedup,
1M-scale, installed-Agent, physical research or general memory-allocator qualification.

## Outcome

Three packed-storage implementations were tested and rejected. The existing
independent row allocation, bit-order metadata pass and guarded FMA factorization
remain in production. No new representation, alternate factor algorithm, unsafe
memory access, persistent cache, global allocator or platform-specific memory
setting is retained. Experimental storage code and its extra abstraction were
removed locally and from the isolated Linux source tree, without reverting the
previous performance work or unrelated Agent changes.

The retained change closes an instrumentation gap: direct dense solves now expose
`solve_spd_dense_release` after successful original-equation validation. Previously
factor disposal was included only in outer solve timing, not in any of the five
dense subphases. Hotspot selection can now identify it with a storage-lifecycle
hint. The prepared-solver path continues to retain its factor for repeated solves;
no artificial per-solve disposal was added there.

The fresh-process conversion control now also measures substitution and factor
release before allocating its reference factor. `total_ms` keeps its previous
conversion-plus-factor meaning; `lifecycle_ms` is the sum of conversion, factor,
solve and release. RHS construction, reference validation and statistics calls
are outside these timed phases. The parent checks finite nonnegative timings and
the lifecycle sum. Fault counters now use the native C `long` type, avoiding an
unnecessary 64-bit Unix assumption in this test helper.

## Rejected Experiments

All candidates reused the same LU update, exact scaling, pivot and validation
logic. Borrowed disjoint row views allowed pivots without copying whole rows.
During experimentation, Mac regressions and additional factor-bit, extreme-range,
permutation and cancellation-trace controls passed. Those storage-specific tests
were removed with the unused implementation; they are not counted as delivered
coverage for a new backend.

1. A single zeroed buffer followed by sparse scatter reduced conversion time,
   but subsequent factorization became slower for planar cases. The aggregate
   result was a regression, despite lower process peak RSS.
2. A single buffer constructed from zero intervals and existing coefficients
   moved initialization work back into conversion. Whole-solve results still
   regressed for the planar cases.
3. Bounded blocks targeted at 64 KiB reduced the number of row allocations without
   one large matrix allocation. Whole-solve planar results still regressed.

Linux x86_64 Ryzen 7 7735H, Rust 1.95.0, generic release target. Each campaign
used the preceding production executable as baseline, six `core/large` cases,
31 adjacent AB/BA pairs per case, and a fresh child process for every sample.
Owned builds/tests did not overlap measurement. No samples were excluded or
retried. Time/RSS gates remained 25%/20%, with the same 1-ms baseline time floor.

| Case | Zeroed single buffer, time change | Direct single buffer, time change | Bounded blocks, time change |
| --- | ---: | ---: | ---: |
| `axial-bar-large` | -1.26% | -12.28% | -16.90% |
| `truss-roof-large` | -5.33% | +2.53% | +3.67% |
| `space-frame-large` | +4.72% | -0.90% | -0.11% |
| `plane-panel-large` | +5.34% | +6.20% | +7.10% |
| `plane-quad-panel-large` | +5.06% | +4.55% | +6.46% |
| `heat-plane-quad-large` | +3.23% | +0.15% | +1.28% |

All three passed the broad gate, but passing the gate was not considered enough
to adopt them. Planar process peak RSS decreased about 2.4%-8.4%; this tradeoff
did not meet the goal of reducing complete-solve latency. The axial case does not
exercise dense LU and is below the timing floor; its apparent gains are not
attributed to storage. RSS is a whole-process high-water mark, not storage bytes.

The first experiment's triangle conversion was approximately 1.91 ms, while its
factorization rose to approximately 4.22 ms. This supports rejecting a decision
based on conversion alone. These experiments do not isolate allocator, page-fault,
cache-layout or deallocation effects sufficiently to claim a unique root cause.
The newly added release timer measures the restored production implementation;
it must not be used to invent release costs for the discarded candidates.

## Final Production Verification

Baseline executable SHA-256:
`483012a1d3b1a8be7a0ed990496ba2c463da9dbc740f694dc0a2a9aff3619949`.
Final executable SHA-256:
`b3eae58443e94a36fe2ef56db3854d355cf49fddaececb280a44ef38d85feeed`.

After removing the candidates, a fourth 31-pair campaign checked the instrumented
production solver. Across all four campaigns, 1488 successful records were
independently checked for pair order/counts, exact retained numerical-summary
equality within each case, median reconstruction and maximum RSS reconstruction.
Summary equality is not a full nodal-field dump; existing bit-level factor/solve
regressions remain the numerical kernel evidence.

| Case | Baseline median ms | Final median ms | Time change | Peak RSS change |
| --- | ---: | ---: | ---: | ---: |
| `axial-bar-large` | 0.153202 | 0.120122 | -21.59% | -18.55% |
| `truss-roof-large` | 9.068358 | 9.140469 | +0.80% | -6.27% |
| `space-frame-large` | 4.606534 | 4.722474 | +2.52% | -5.91% |
| `plane-panel-large` | 9.117627 | 9.331200 | +2.34% | -4.74% |
| `plane-quad-panel-large` | 9.895188 | 9.984757 | +0.91% | -7.91% |
| `heat-plane-quad-large` | 2.174137 | 2.161996 | -0.56% | -7.12% |

The unchanged gate passed. This table is an instrumentation regression check,
not an optimization claim. No new solver speedup or memory saving is claimed from
these small campaign differences. Original-equation tolerances, dense/iterative
thresholds and numerical algorithms are unchanged.

The restored production implementation's release medians were 0.007341 ms for
truss, 0.008450 ms for triangles, 0.015614 ms for quads and 0.006279 ms for heat.
Release is therefore not the present dominant stage. Triangle/quad conversion
remains approximately 3 ms and substitution approximately 1.8 ms in this campaign.
This prioritization concerns these bounded cases, not every operator family.

## Validation

- Final Mac ARM64 solver non-spectrum partition: 961 passed, 19 ignored,
  292 filtered. Successful profiles contain exactly six nonnegative finite phases;
  invalid inputs, cancellation and fresh replay retain their existing behavior.
- Final Linux x86_64 release general partition: 1185 passed, 44 ignored,
  44 material-search tests filtered, in 53.39 seconds.
- The updated fresh-process lifecycle control passed, retaining all 144 records
  across four fixtures and three row-storage constructions. Independent checks
  verified counts, warmup labels, nonnegative timings and lifecycle sums. Existing
  post-timing solution-bit checks passed in every child.
- Mac Benchmark tests passed 86 unit tests (21 ignored), four gate-artifact tests
  and three paired-process integration tests, including the new release-hotspot
  selection and complete profile propagation checks. Mac strict solver Clippy passed.
- Linux strict solver Clippy still fails with the same 46 unique out-of-scope
  diagnostics; none points to the final source/test files modified here. No global
  suppression or unrelated cleanup was applied.
- Formatting, whitespace, source/document line limits, documentation book/inventory
  and tensor structure/command/self-tests passed. Qualification remains unchanged:
  0 structural gaps, 2 maturity gaps, 29 evidence-grade gaps, 23 P0 gaps and blocked
  aggregate status. Windows, old non-FMA x86 and Mac performance are not qualified.

## Artifacts And Reproduction

Raw campaigns are ignored under `tmp/dense-contiguous-20261120/`: `lazy-`, `eager-`
and `blocked-` identify discarded candidates; unprefixed files identify the final
instrumented production version. Each includes per-pair samples and summaries.
Only small diagnostic records are retained; no installed App or runtime was changed.
The temporary baseline executable was deleted after verification. Retained artifacts
occupy approximately 2.5 MiB per machine, not an extra release package. Daily Linux
service PIDs and their November 15 start times are unchanged. No commit, push,
version bump, credential use, model API request or kernel setting change occurred.

```sh
cargo test --release --locked --offline --manifest-path workers/rust/Cargo.toml \
  -p kyuubiki-solver --lib fresh_process_conversion_cost \
  -- --ignored --nocapture --test-threads=1
```

Run the cold control alone. Historical candidate source code is deliberately not
kept as a second production implementation; its recorded experiments are not
promoted to current backend qualification. The existing verified dense evidence
entry is extended only with the release-profile and hotspot-contract checks.
