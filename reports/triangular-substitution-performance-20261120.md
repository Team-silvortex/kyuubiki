# Triangular Substitution Performance

Date: 2026-11-20. Follow-up to the
[dense storage lifecycle study](dense-storage-lifecycle-performance-20261120.md).

This is bounded triangular-substitution performance evidence, not 1M-scale,
installed-Agent, physical research, arbitrary-precision or durable restart qualification.

## Retained Change

The shared ordinary triangular-row loop now avoids accumulating a finite product
whose coefficient is exactly zero, unless the running sum is itself zero. In that
case the original multiplication and addition still execute to preserve signed-zero
bits. Both operands are checked for finiteness before the shortcut, including the
value paired with a zero coefficient. Nonzero coefficients retain the original
product, accumulation order and range checks, even when the product underflows to
zero. No approximate-zero threshold, reassociation or fused accumulation is added.

The sticky exceptional-range flag, scaled recovery implementation, final quotient
checks and original-equation validation remain unchanged. Cancellation is still
polled at the original 1024-operand boundaries, not after counting nonzero entries.
Dense LU, banded Cholesky and exceptional chain substitution share this helper;
the change is not a new engine/operator interface or a separate solver backend.

Five regressions compare result bits or exact errors against a frozen copy of the
previous ordinary loop, including range-checkpoint traces, signed zero, invalid
operands, underflow/overflow, random finite bit patterns and ordinary mixed-sign
rows. The cancellation test starts with a nonzero sum followed by zero coefficients
and compares the actual visited operand index as well as the interruption outcome.
Existing prepared-factor cancellation and replay tests remain in the broad suite.

## Rejected Broader Shortcut

The first candidate skipped products when either operand was zero. Two complete
31-pair campaigns showed gains in several cases, but the all-nonzero row control
was 18%-19% slower at lengths 128, 512 and 968. It was not retained merely because
the broad whole-solve gate passed. The final implementation branches only on a
zero coefficient; a zero solved value follows the ordinary nonzero-coefficient path.

The opt-in control runs three warmups and 31 alternating AB/BA pairs, with 128
row solves per timed sample and result-bit checks outside the timer. Final controls
use those same three lengths, with all coefficients nonzero or one nonzero every
8/64 entries. All-nonzero rows were approximately 2%-4% faster in the final run;
the zero-heavy rows were approximately 45%-47% faster. These are small repeated-row
controls, not complete simulation throughput or a universal dense-input guarantee.

## Complete Solve Measurements

Linux x86_64 Ryzen 7 7735H, Rust 1.95.0, generic release target. Both final campaigns
use the preceding instrumented production executable, six `core/large` cases,
31 adjacent AB/BA pairs per case and a fresh child process for every sample.
Owned builds/tests did not overlap measurement. No samples were discarded.
Time/RSS gates remain 25%/20%, with the existing 1-ms baseline timing floor.

Baseline SHA-256:
`b3eae58443e94a36fe2ef56db3854d355cf49fddaececb280a44ef38d85feeed`.
Final SHA-256:
`de8d76d097214ed71c80e5519227bc3aa6606530d5621bce8ae77de8bd815195`.

| Case | First final run, time change | Confirmation baseline ms | Confirmation current ms | Confirmation time change |
| --- | ---: | ---: | ---: | ---: |
| `axial-bar-large` | -8.70% | 0.126714 | 0.159016 | +25.49% |
| `truss-roof-large` | -0.05% | 9.099194 | 9.289711 | +2.09% |
| `space-frame-large` | -6.41% | 4.908245 | 4.358479 | -11.20% |
| `plane-panel-large` | -8.89% | 9.462530 | 8.942770 | -5.49% |
| `plane-quad-panel-large` | -6.56% | 9.998697 | 9.432650 | -5.66% |
| `heat-plane-quad-large` | -4.49% | 2.239884 | 2.036964 | -9.06% |

Both final gates passed. The axial result is below the time floor and does not
exercise dense LU; its large relative variation is retained, not advertised as
an optimization. The truss total did not show a repeatable improvement. Its
confirmation factor phase increased about 3.3%, despite the substitution reduction.
This measurement does not isolate a unique cause for that unchanged factor code's
timing difference, nor prove that every workload benefits.

Confirmation substitution medians were 0.576598 -> 0.430407 ms for truss,
1.922375 -> 1.226158 ms for triangles, 1.887007 -> 1.224393 ms for quads and
0.436729 -> 0.270199 ms for heat: approximately 25%-38% reductions. Conversion
still costs about 3 ms for the planar cases, and factorization remains important.
Per-phase medians are diagnostic and need not sum to the median complete solve.
Whole-process peak RSS passed its unchanged gate; no allocation or memory-complexity
improvement is claimed from this arithmetic change.

Across the two rejected-candidate and two final campaigns, all 1488 successful
sample records were independently checked for counts, alternating side order,
exact retained numerical-summary equality, median reconstruction and maximum-RSS
reconstruction. Of these, 744 records belong to the final implementation. Summary
equality is not equality of a complete nodal-field dump; the frozen-reference tests
provide separate row-level bit and error evidence.

## Validation

- Mac ARM64 solver non-spectrum partition: 966 passed, 20 ignored, 292 filtered.
  All five new bit/error/trace/index regressions passed. Strict solver Clippy passed.
- Linux x86_64 release general partition: 1190 passed, 45 ignored, 44 material-search
  tests filtered, in 53.54 seconds. This includes the shared banded and chain
  substitution regressions and the modal-spectrum tests excluded on the Mac.
- Mac benchmark tests: 86 unit tests passed (21 ignored), plus four gate-artifact
  tests and three paired-process integration tests.
- Linux strict solver Clippy still fails with 46 unique existing diagnostics.
  Comparing diagnostic code, path and line against the preceding record found no
  additions or removals; neither modified code file has a diagnostic. No global
  suppression or unrelated lint cleanup was applied.
- Formatting, whitespace, 800/2000 source/document line limits, documentation
  book/inventory and tensor structure/command/self-tests passed. The existing
  verified evidence entry is extended, not promoted. Aggregate qualification stays
  blocked: 0 structural gaps, 2 maturity gaps, 29 evidence-grade gaps and 23 P0 gaps.

## Artifacts And Reproduction

Ignored raw records are under `tmp/substitution-zero-20261120/`. Unprefixed and
`confirm-` files describe the rejected broader shortcut; `final-` and
`final-confirm-` describe the retained implementation. `control.log` contains the
rejected dense control, while `coefficient-control.log` and `final-control.log`
record the narrower control. Small reports and logs are retained, not release
packages. No App installation, daily service replacement, version bump, commit,
push, model API request, global CPU flag or kernel-setting change is part of this work.
The owned temporary baseline executable was deleted after verification. Retained
records occupy approximately 2.6 MiB per machine. Daily Linux deployment and Agent
service PIDs and their November 15 start times remained unchanged.

```sh
cargo test --release --locked --offline --manifest-path workers/rust/Cargo.toml \
  -p kyuubiki-solver --lib paired_zero_substitution_cost \
  -- --ignored --nocapture --test-threads=1
```

Run the opt-in control alone. Ordinary CI checks correctness without asserting
nanosecond-scale timing thresholds. The prior executable is required for historical
complete-solve comparisons; the test-only frozen row loop is not an alternate
production solver. Windows, old non-FMA x86 hardware and Mac performance are not
qualified by these Linux timing measurements.
