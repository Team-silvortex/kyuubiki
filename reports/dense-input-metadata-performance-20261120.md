# Dense Input Metadata Performance

Date: 2026-11-20. Follow-up to the
[FMA batch-width study](dense-batch-width-performance-20261120.md).

This is bounded input-metadata diagnostic evidence, not a new solver speedup,
1M-scale, installed-Agent, physical research or durable restart qualification.

## Decision

Reject the candidate that derives row scales and negative-zero flags while
scattering sparse entries into independent dense rows. Two complete-solve
campaigns showed a repeatable truss regression and no consistent general gain.
The existing independent-row allocation, dense metadata scan and runtime-checked
eight-plus-four FMA implementation remain in production. No numerical tolerance,
solver selection, cancellation policy or performance gate was relaxed.

After removing the candidate, the rebuilt Linux benchmark's SHA-256 exactly
matches the pre-experiment baseline:
`153717a89d2da65996858859ccc8e31a977363d1dce4d49bc393e66f70ae7eef`.
Rejected candidate SHA-256:
`ac13ae73d4016d54c04bf8cd193f8718460bbd91cc87e01363c40414aef72a3a`.

## Candidate And Correctness Controls

The experiment owned the matrix and metadata together, consuming them at
factorization rather than caching metadata against externally mutable rows.
Strictly increasing sparse columns allowed metadata to be accumulated during
scatter. Unordered or duplicate columns fell back to scanning the completed row:
last writes can erase a prior maximum, negative zero or nonfinite value.

Five candidate-specific tests checked signed-zero and finite exponent boundaries,
deterministic finite bit patterns, overwritten entries, shape/nonfinite/singular
error precedence, scaled and permuted factors, source ownership, cancellation
checkpoint traces and fresh replay. Factor and repeated-solve results were checked
bitwise against the ordinary route and the existing frozen factor reference.
All five passed on Mac; the candidate's broader non-spectrum partition passed
974 tests with 21 ignored and 292 filtered. Strict Mac solver Clippy also passed.
These correctness results did not justify accepting slower complete solves.

The experimental production entry point, metadata module and five dedicated
tests were removed from the active source tree. Their small source snapshots
remain with the ignored experiment records, not in shipped code or active
coverage claims. Existing production metadata/range/dispatch tests remain.

## Complete Solve Measurements

Linux x86_64 Ryzen 7 7735H, Rust 1.95.0, generic release target. Each campaign
used six `core/large` cases with 31 adjacent AB/BA pairs and fresh sample
processes. Owned builds/tests did not overlap measurements; daily services stayed
running. All samples were retained. Existing gates remained 25% median time,
20% peak RSS and the 1-ms baseline timing floor.

| Case | First time change | Repeat baseline ms | Repeat candidate ms | Repeat time change |
| --- | ---: | ---: | ---: | ---: |
| `axial-bar-large` | -22.84% | 0.130465 | 0.146425 | +12.23% |
| `truss-roof-large` | +7.98% | 8.054276 | 8.508930 | +5.64% |
| `space-frame-large` | +0.62% | 4.557851 | 4.493390 | -1.41% |
| `plane-panel-large` | -2.85% | 8.721000 | 8.718004 | -0.03% |
| `plane-quad-panel-large` | +1.10% | 9.335034 | 9.488302 | +1.64% |
| `heat-plane-quad-large` | -6.40% | 2.046889 | 2.103005 | +2.74% |

Both broad regression gates passed, but the candidate was still rejected.
Passing a 25% guardrail is not evidence of improvement. Axial is below the time
floor and does not exercise dense LU; its changes are not attributed to this
optimization. The heat improvement did not repeat. Truss's first factor median
rose from 5.772366 to 6.584901 ms despite removing the full metadata scan.
The repeat factor median remained approximately 6.581 ms. Phase medians are
independently aggregated and do not necessarily sum to the complete median.

All 744 successful sample records were independently verified for case/pair
counts, alternating order, exact retained numerical-summary equality, median
reconstruction and maximum-RSS reconstruction. These summaries are not complete
nodal-field dumps; the separate bitwise factor/solve tests provide the numerical
parity controls.

## Fresh-Process Control And Code Generation

The existing cold-conversion harness temporarily gained a fourth mode for the
candidate. Four fixtures used 12 rotating-order rounds per mode: three warmups
and nine measured samples, for 192 fresh child processes. Each child timed
conversion, factorization, substitution and factor release, then checked solution
bits against the ordinary path. No reference dense allocation preceded timing.

| Fixture | Ordinary lifecycle ms | Candidate lifecycle ms | Change |
| --- | ---: | ---: | ---: |
| 128-row banded | 0.219873 | 0.214182 | -2.59% |
| 256-row dense | 3.612576 | 3.427668 | -5.12% |
| 512-row banded | 2.733585 | 2.939392 | +7.53% |
| 968-row banded | 7.692960 | 7.751892 | +0.77% |

This control compares routes within the candidate binary, not the untouched
baseline executable. It is diagnostic and also shows no uniform gain. The
968-row median conversion minor-fault count was 1841 versus 1844; this is not
evidence that page faults explain all conversion time or the regression.

The inspected candidate factor function still contains two vector `vfmadd213pd`
instructions and no `Wrapped::call_mut` calls. The earlier closure-inlining
failure was not reproduced. Metadata placement also changed factor entry/code
generation and memory access order. Cache effects versus code-layout effects
have not been isolated, so neither is claimed as the root cause.

## Validation And Artifact Boundaries

The restored Mac ARM64 non-spectrum partition passed 969 tests, with 21 ignored
and 292 filtered. Candidate-only tests are not counted as retained coverage.
Strict Mac solver library/test Clippy passed. The restored Linux release general
partition passed 1193 tests, with 46 ignored and 44 separately partitioned
material-search tests filtered, in 52.51 seconds. Linux strict Clippy still fails
with the same 46 unique existing diagnostics. Comparing diagnostic code, file
and line against the preceding study found no additions or removals; no lint
suppression was introduced.

Formatting, whitespace, documentation book/inventory, source/document line limits,
tensor structure/command checks and tensor self-tests passed. The existing
evidence record links this negative experiment without increasing coverage or
maturity: 0 structural gaps, 2 maturity gaps, 29 evidence-grade gaps, 23 P0 gaps,
and blocked aggregate status remain unchanged.

Raw paired records, cold samples, verification results, small disassemblies and
five candidate source snapshots are ignored under
`tmp/dense-input-metadata-20261120/`. Unprefixed paired files identify the first
campaign; `repeat-` identifies the second. The active cold harness is restored
to its original three modes, so its current command is not the archived
four-mode experiment. No experimental backend or metadata cache remains active.
The redundant owned baseline binary was removed after hash verification; retained
records and source snapshots occupy less than 2 MiB per machine. Daily
deployment/Agent service PIDs and their November 15 start times were unchanged.

No installed App/runtime, version, daily service configuration, Git index,
commit or remote branch was changed. No model API, kernel permission change or
global CPU flag was used. No Windows or Mac performance gain is claimed.
