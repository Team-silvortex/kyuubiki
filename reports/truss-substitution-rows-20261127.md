# Which roof-truss substitution rows got slower?

On Linux x86_64 the regression in the [polling study](substitution-checkpoints-performance-20261127.md)
localizes to **forward substitution, factor rows 256 through 506**, not to the
backward pass. Indices below are zero-based reduced LU indices, not element or
node IDs. No production kernel, tolerance or CI gate changed in this investigation.

## Actual workload

The benchmark exported its own `core/large` case, `truss-roof-large`: 255 nodes,
507 members, 507 free DOFs. One dense solve was observed; there was no correction
solve to confuse with the measured substitution stage. Both passes have one
row of every length from 0 to 506: none reaches the 1024-operand poll. The
coefficients are the actual factors **after** pivoting and fill-in. The diagonal
is the divisor, not a dot-product operand. Active means both the coefficient
and its solved value are nonzero; no product threshold or tolerance was used.

| Pass | Factor rows | Coefficient slots | Nonzero coefficients | Active pairs |
| --- | ---: | ---: | ---: | ---: |
| Forward | 0–252 | 31,878 | 176 | 0 |
| Forward | 253–255 | 762 | 463 | 0 |
| Forward | 256–383 | 40,896 | 23,051 | 6 |
| Forward | 384–506 | 54,735 | 28,307 | 7,995 |
| Backward | 506–253 | 32,131 | 32,131 | 32,131 |
| Backward | 252–0 | 96,140 | 19,614 | 19,614 |

Length or coefficient density alone does not describe the hot rows: forward
row 367 has 197 nonzero coefficients but **zero** nonzero operand pairs. The
first forward row with any active pair is 381. In backward substitution all
51,745 nonzero coefficients meet a nonzero solved value.

## Timing evidence

Two independent Linux release test processes. Median **paired** change (current
minus previous); positive is slower. Whole passes update the solution in place
in dependency order, including the same initial slice copy on both sides.

| Scope | Run 1 | Run 2 |
| --- | ---: | ---: |
| Forward pass | +27.17 µs | +26.30 µs |
| Backward pass | −4.62 µs | −3.76 µs |
| Forward block 384–399 | +1.89 µs | +1.86 µs |
| Forward block 400–415 | +1.80 µs | +1.91 µs |
| Backward block 282–267 (dense) | +0.28 µs | +0.28 µs |
| Backward block 42–27 (sparse) | −0.96 µs | −0.94 µs |

Rows 256–506 account for **94.8% / 95.1% of the sum of forward block
median deltas**, not of total solve time. Each of those 251 rows was slower
in at least 20/24 isolated pairs in **both** runs. Specific examples:

| Forward row (= length) | Nonzeros | Active | Run 1 delta | Run 2 delta |
| ---: | ---: | ---: | ---: | ---: |
| 367 | 197 | 0 | +121.70 ns | +119.77 ns |
| 394 | 208 | 14 | +124.68 ns | +126.55 ns |
| 396 | 209 | 16 | +121.78 ns | +125.53 ns |
| 495 | 252 | 115 | +132.66 ns | +124.59 ns |

All four examples were slower in 24/24 pairs in each run. These are repeated
hot-row measurements, **not** timers inserted in a live solve. Both whole-pass
and block replay support the forward/backward distinction. A single macOS arm64
control with the same input and coefficient counts gave **−13.68 µs forward,
−13.56 µs backward**. Do not roll back the kernel everywhere on the strength
of the Linux result.

Next experiment: compare loop forms on the same Linux slice pairs, stratifying
by zero solved values as well as nonzero coefficients. Check signed zeros,
nonfinite rejection, exceptional-range replay and cancellation before trying a
change in the full benchmark. Attribution to particular instructions or branch
misses has not been measured.

## Reproduction

From the repository root, choose an empty or disposable output directory. No
model API, Agent, new dependency or external fixture is required.

```sh
out="$PWD/tmp/truss-row-probe-20261127"
mkdir -p "$out"
export KYUUBIKI_TRUSS_ROW_INPUT="$out/catalog.json"
cargo test --release --locked --offline --manifest-path workers/rust/Cargo.toml \
  -p kyuubiki-benchmark export_truss_roof_large_row_probe -- --ignored
for run in first second; do
  KYUUBIKI_TRUSS_ROW_OUTPUT="$out/$run.tsv" \
    cargo test --release --locked --offline --manifest-path workers/rust/Cargo.toml \
      -p kyuubiki-solver --lib profile_truss_roof_large_substitution_rows \
      -- --ignored --nocapture
done
```

Exported input SHA-256: `814809ce85461688d663f04f32009a610127df7014317a704bc657aa183c4e29`.
The probe uses the existing frozen scalar reference and current dense wrapper,
both behind the same function-pointer boundary. It checks every result bit in
both directions and the final values against the real solve. For each pass,
16-row block and individual row it runs four warm-up and 24 alternating AB/BA
pairs (8, 16 and 64 repetitions respectively). TSV records include traversal
endpoints, first permuted equation, slots, nonzeros, active pairs, both medians,
paired median delta and slower-pair count. Blocks and rows read the exact
already-solved values; their medians need not sum to a pass median. Replay
does not time factorization, per-row solver-control checkpoints, verification
or a full research job. Raw inputs and timings stay under Git-ignored `tmp/`.
