# Triangular substitution: polling once per complete block

Measured 2026-11-27 against the [pivot-selection baseline](dense-pivot-reduction-performance-20261120.md).
The ordinary triangular solve now processes full 1024-operand blocks, polling
for cancellation after each block, then processes its remainder without polling.
Previously it checked the index after every operand to decide whether to poll.
An empty row or a row shorter than 1024 still makes no ordinary-loop poll. An
exact multiple still polls after its last operand. An invalid operand at a block
end is rejected before that poll; the iterator does not consume the next block
after cancellation.

Accumulation still visits operands in order, checks both for finiteness, and
preserves signed-zero arithmetic. The exceptional-range path receives the
original iterator from the beginning. No tolerance, polling interval, solver
selection or public API changed. No allocation or unsafe code was added.

## Complete solves

Linux x86_64 release, six `core/large` cases, two campaigns of 31 alternating
pairs per case, each side in a fresh process. All 744 samples were checked for
pair order, equal numerical summaries, reconstructed median time and maximum RSS.
These summaries do not compare every nodal value. Both unchanged 25% time / 20%
RSS gates passed (1-ms timing floor). Times below are changes in whole-solve
medians; negative means faster.

| Case | First | Second |
| --- | ---: | ---: |
| Axial bar | -4.62% | +5.38% |
| Roof truss | -3.38% | +0.43% |
| Space frame | -2.39% | -3.11% |
| Plane triangles | -2.15% | -1.12% |
| Plane quads | -1.89% | -3.47% |
| Heat quads | -3.54% | -0.06% |

Keep as a bounded improvement for zero-heavy rows, not a universal speedup.
For example, quad substitution alone was 0.49% and 2.02% faster, but truss
substitution was **4.14% and 5.89% slower**. Changes in other phases cannot be
attributed to the polling loop. Axial is below the timing floor. Peak process RSS
changes ranged from -0.34% to +5.27%; no memory improvement is claimed.
The [actual-row follow-up](truss-substitution-rows-20261127.md) localizes the
Linux penalty to forward substitution; the backward pass alone did not regress.

## Boundary controls

Three regressions compare the new implementation with the preceding scalar loop:
result bits across full blocks and remainders; cancellation and nonfinite-input
error precedence including the last operand visited; and range-recovery errors,
observer traces and fresh replay. Existing independent row, factor and
original-equation tests remain in place.

The opt-in control tests eight lengths (128 to 2049) and three nonzero-coefficient
strides (1, 8, 64) with 128 solves per timed batch. All 1632 sample records match
the three-warmup/31-measured alternating-pair schedule. All 16 stride-8/64
controls improved (4.1%-10.7%). The eight all-nonzero controls ranged from 9.7%
faster to 3.7% slower. This measures repeated rows in one process, not sustained
Agent throughput. It uses a slice of coefficient/value pairs; the dense solver's
separate slices are exercised by the complete benchmarks.

```sh
cargo test --release --locked --offline --manifest-path workers/rust/Cargo.toml \
  -p kyuubiki-solver --lib paired_chunked_substitution_cost \
  -- --ignored --nocapture --test-threads=1
```

Mac non-spectrum solver tests: 975 passed, 23 ignored, 292 filtered. Linux
release general partition: 1199 passed, 48 ignored, 44 material-search tests
filtered. Mac strict solver Clippy passed; Linux strict Clippy still reported
the same 46 existing diagnostics by code, file and line. Neither a CI threshold
nor a test exclusion was changed for this experiment.

Raw results use the original experiment directory
`tmp/substitution-checkpoints-20261121/` (Git-ignored). Baseline executable SHA-256:
`b318f4840e814125f9ee9ca1c89878acfef05fb9f9c4cf15427017a033542a24`;
candidate: `8840b1264170ab546552af26d2a02dd555c391cf8c40134eae9ad38f9c9ae86a`.
These are Linux solver measurements, not Mac timing, installed-Agent or 1M evidence.
