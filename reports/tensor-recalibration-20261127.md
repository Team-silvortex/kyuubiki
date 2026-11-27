# Daji tensor calibration: laboratory pilot

2026-11-27, working-tree overlay on `28b72a42`. Profile
`daji-3-7-hardening`; the Rust SDK used in the pilot reports 3.7.8. Neither
the client version nor a systemd service path attests the Linux binary version.

## Retained evidence

The [first pilot](../docs/lab-first-pilot.html#cross-host) used the same
[official SDK example](../sdks/rust/examples/cantilever_lab_pilot.rs) twice:
Mac arm64 local Agent `lab-week1-beam` and, over a host-key-checked SSH
tunnel, Installer-managed Linux x86_64 service `kyuubiki-lab-solver`.
The six independent remote jobs covered 3 and 4 mm thickness at 0.5, 1 and
2 N. This is nominal static displacement, not an installation, timing,
interruption, GUI, native TLS, SDK parity or physical measurement campaign.

| Artifact | SHA-256 |
| --- | --- |
| Mac manifest, run `beam-1795777860016898000` | `56619d79e44144f930400e8ec95487f5586bf2f20b539914ac0d5ebd5f10c466` |
| Linux manifest, run `beam-1795778445877596000` | `46a3c680f9a4e9d9b7f97f22b22352e0035896139edcf541cb49eef7abb52782` |
| Independent three-way comparison | `2d831302b692376a9eda04d2729c013334e54b10aaabdfa85927b1a639bdc869` |
| Cross-host evidence tarball | `ac980743b633e8a82dbbc0fcc57dbe8d4d54d3e8bc06d485a8408a42b072a420` |

For this calibration the archive was unpacked into an empty directory and its
[offline auditor](../scripts/compare-cantilever-pilot.py) rerun there. The 24
input/result hashes matched; the regenerated comparison was byte-identical to
the sealed comparison. All 54 checks passed: three signed displacements per
case, each checked Mac/Linux, Mac/analytic and Linux/analytic. Maximum absolute
differences respectively: 4.55e-18, 1.52e-18 and 6.07e-18 m. See the pilot
for replay instructions. The tensor checks repository witnesses; running the
tensor alone does not fetch the archive, re-execute the Agent or replay the audit.

## Same-tree result

Both columns use the November 27 working tree, including the existing dense
solver evidence edits. Only the pilot registry was added between the two runs.
The November 13 snapshot is historical, not the baseline for this delta.

| Measure | Before | After |
| --- | ---: | ---: |
| Modules / paradigms / required coordinates | 13 / 11 / 77 | 13 / 11 / 77 |
| Claims (proven / partial / open) | 499 (486 / 12 / 1) | 500 (487 / 12 / 1) |
| Named scenarios at target | 33 / 77 | 34 / 82 |
| Open named scenarios | 44 | 48 |
| Coordinates meeting all targets | 48 / 77 (62.3%) | 47 / 77 (61.0%) |
| Below target (P0 / P1) | 29 (23 / 6) | 30 (24 / 6) |
| Structural / missing-dimension gaps | 0 / 2 | 0 / 2 |
| Dimension-score progress / external P0 gaps | 94.0% / 1 | 94.0% / 1 |
| Release claim | blocked | blocked |

One new verified scenario belongs to `sdk-headless/sdk_headless/execution`.
Four new obligations have no qualifying claim. Of their four coordinates,
only `runtime-agent-cli/validation` had previously met all targets: the new
pilot-specific interruption requirement reopens it. No implementation or old
evidence was removed. Neither 61.0% nor 94.0% is code coverage, a probability
of correctness, or a lab go/no-go decision. Grades, weights and gates did not change.

## Priorities

The computed global queue now starts with Workbench validation (600),
Headless SDK (585), Solver validation (480), Installer deployment/update (475)
and Worker SDK protocol (455), using the report's priority score before its
P0 weighting. Workbench is first because the named independent project reopen
adds to its other open scenarios, not because a new UI failure was observed.
Missing dimension evidence remains protocol/Worker SDK security and
Workbench/Headless execution. The separate usability release gate is still false.

For the lab, do the work in dependency order rather than ranking order:

1. Installer: cold install a pinned candidate on a disposable setup and match
   the actual running binary digests to the release records.
2. Workbench: an independent operator exports, closes and reopens this same
   project without developer help. Preserve case, unit and result identity.
3. Agent: exercise disconnect, forced process stop and lost acknowledgement
   separately on the disposable installation; recover or explicitly mark
   unresolved, without silently duplicating the original job.
4. Solver validation: lock real geometry, material provenance, blind predictions
   and uncertainty rules before collecting and unblinding physical readings.

The [pilot registry](../config/architecture/module-function-coverage-evidence/lab-cantilever-qualification.json)
contains the exact bindings. Run `make check-module-function-coverage-tensor`
for the current machine report; do not count named scenarios as additional
coordinate gaps. No remote restart, new solve or physical measurement was
performed by this recalibration.

### Subsequent Workbench rehearsal

After calibration, the [project reopen rehearsal](../docs/lab-first-pilot.html#project-reopen)
added one verified Workbench execution claim (501 total). The installed
independent-operator target remains qualified and unmet: 47/77 coordinates
and 34/82 named scenarios still meet their targets. The GUI exported an
isolated project populated with the six retained Linux responses, and a fresh
Chromium context reopened the actual file against an empty job history.
Default synthetic regression and opt-in retained-run rehearsal passed.
Neither a new solve nor an independent installed WebView run occurred.
The sealed desktop-wide report also predates the Agent API security, model
connection and archive reopen suites; this targeted run does not refresh it.
