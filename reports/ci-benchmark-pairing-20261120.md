# Interleaved CI Benchmark Sampling

Reviewed November 20, 2026. Scope: the native benchmark harness and its CI lane.
No solver algorithm, numerical acceptance, runtime service or product version is
changed. Pending Agent recovery and tensor work is not part of this fix.

## Observed Failure

[CI run 43438664216](https://github.com/Team-silvortex/kyuubiki/actions/runs/43438664216)
has one failed job, `rust-test`, at the paired performance gate. Its other jobs,
including numerical tests and dependency audit, passed. The current Windows
operator qualification at the same commit also passed; its earlier red run is
not a remaining failure at HEAD.

The artifact identifies baseline `3ff09c0273bbaf16120fd41db2f84cd93701bade` and
current `607c1ca4b4500a1a3a57787ec406296ba6d45c25`. The `plane-panel-large` median
changed from 3928.436881 ms to 7129.040789 ms (+81.47%), exceeding the existing
25% limit. Other case medians changed by at most about 4.6%; the other five RSS
deltas and the panel's +0.34% RSS delta stayed within the memory limit. The
panel's matrix nonzero count, residual, displacement and stress agree exactly
in the retained reports.

The benchmark, solver, engine, protocol, workspace manifests and lockfile are
unchanged between those revisions. This is not evidence of a changed solver
algorithm. It is consistent with runner or process-placement variability, but
the aggregate reports cannot establish the precise external cause. The previous
31-sample improvement still measured all baseline cases, then all current cases,
so the two phases could experience different sustained conditions.

## Correction

Both binaries are now built before sampling. CI retains the base executable
before compiling the current revision with the same pinned toolchain and build
profile. For each case, each pair runs baseline/current or current/baseline in
alternating order. Both use fresh processes and exactly one measured solve per
sample. The complete 31 samples determine each revision's median; none are
discarded or retried. Six cases produce 372 attempt records on a successful run.

The original 25% median and 20% RSS thresholds and 1-ms timing-only floor remain.
Child failures, invalid identity/configuration, malformed timing summaries,
shape changes and output aliasing cannot silently pass. A raw JSONL journal is
flushed after every attempt, including failures. Successful summaries and the
comparison are retained before regression-gate exit. The paired RSS scope is
explicitly distinct from previous per-case repeated-process measurements.

This is a reduction of temporal phase bias, not a claim of immunity to shared
runner contention, thermal behavior or scheduler effects. It does not replace
release qualification on dedicated hardware. Historical evidence is unchanged.

## Verification

Mac ARM64 and Linux x86_64 each passed 82 benchmark unit tests and seven real-CLI
integration tests. The 21 existing large-scale generation tests remain excluded
from this ordinary lane; no existing test was newly ignored. New controls cover
AB/BA ordering, complete aggregation, exact attempt counts, retained errors,
rejection of actual +80% timing/+40% memory regressions, invalid sample data,
option incompatibilities, output aliasing, and nonzero child exits despite valid
success JSON. Workflow assertions retain the sample count, thresholds and build
before measurement ordering.

The Linux baseline crate was checksum-matched to the exact failed run's base
revision before building. Its solver/engine/SDK dependency sources and lockfile
also matched the local unchanged inputs. The isolated CI workspace is separate
from daily services; the performance run does not stop or update those services.

The full Linux `core/large` gate completed once, without retries, in approximately
489 seconds of sampling. All 372 records succeeded, with 31 samples per side per
case. Independent artifact checks confirmed alternating AB/BA order, exact counts,
and summary medians and RSS maxima against the raw journal.

| Case | Current median (ms) | Median delta | Peak RSS delta |
| --- | ---: | ---: | ---: |
| `axial-bar-large` | 0.5098 | -2.96% | +10.26% |
| `truss-roof-large` | 478.5162 | +0.14% | +5.00% |
| `space-frame-large` | 1108.9730 | -0.27% | +3.14% |
| `plane-panel-large` | 2840.8752 | -1.16% | +2.91% |
| `plane-quad-panel-large` | 2956.8646 | +0.21% | +2.42% |
| `heat-plane-quad-large` | 322.1310 | -0.87% | +3.18% |

The unchanged gate passed. The sub-millisecond axial case remains below the
timing-only floor; its RSS gate still applies. Slow samples, including the
quad-panel's 4614.5019-ms maximum, remain in the journal and aggregation.
These deltas establish a successful run on this Linux host, not universal
performance guarantees or proof of the historical runner's failure cause.

Mac strict benchmark Clippy, formatting, documentation book/inventory checks,
toolchain-contract checks and repository organization checks passed. Daily Linux
service process identities and start times were unchanged after measurement.
Raw measurements are retained as local test artifacts, not committed generated
data. GitHub CI still requires a fresh run of the committed fix.
