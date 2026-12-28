# Coverage tensor recalibration: installed automation on daji 3.10.6

**27 December 2026.** Compared with the pre-calibration checkout at
`0bbdf81340dc66e8af4c822937cf41b01cc7ae27`. This is an evidence review, not
a new build, a live provider run, an installation or permission to release.

## What changed

The [December 23 review](tensor-recalibration-20261223.md) separated GUI
automation from navigation. After the [P0 follow-up](coverage-p0-3103-20261223.md),
the 3.10.6 baseline had 81 required pairs out of 13 modules x 12 paradigms.
This review keeps those pairs, all earlier scopes, the grade targets, the
`daji-3-10-automation` weights and the external usability decision unchanged.

| Count | Baseline | Recalibrated |
| --- | ---: | ---: |
| Coordinates at target | 49/81 | 49/81 |
| P0 / P1 coordinates still open | 25 / 7 | 25 / 7 |
| Structural gaps / missing required dimensions | 0 / 0 | 0 / 0 |
| Individual dimension grades at target | 191/220 | 193/220 |
| Open: grade only / scenario only / both | 4 / 20 / 8 | 3 / 20 / 9 |
| Scenarios met on the original list | 57/100 | 58/100 |
| Scenarios met on the expanded list | 57/100 | 60/104 |
| GUI automation scenarios met | 9/10 | 11/13 |
| GUI automation owners fully qualified | 0/4 | 0/4 |
| Proven claims / all claims | 522/536 | 524/538 |

The two stronger grades did not change the weakest required grade of either
coordinate. The capped score remains 5,980/6,320 (94.6%). It is not reliability
or code coverage. The 44 open scenarios overlap 32 open coordinates. Twenty
coordinates already meet their general grades and lack only specific scenarios.
Release readiness is still **blocked**, including one separate P0 usability gate.

[![The solver meets three grades but still has four open scenarios.](../docs/assets/screenshots/coverage-tensor-3106.png)](../docs/assets/screenshots/coverage-tensor-3106.png)

## Evidence that moved a grade

- **Hub, execution:** the previously open `hub-lese-installed-provider` now
  has a [scoped receipt](../releases/usability-evidence/3.10.6/installed-lese-provider.json).
  Three completed [installed macOS studies](installed-optical-3106.md) used
  `gpt-6.3-astra`, Lese and two Rust Agents on one Mac. They recorded 5 + 8 + 8
  model calls and 3 + 6 + 6 solves. These are not all attempted sessions,
  a billing audit, or a measure of the probability of success.
- **Workbench, UX closure:** the new `workbench-lese-signed-takeover` uses a
  [different receipt](../releases/usability-evidence/3.10.6/installed-lese-takeover.json).
  The UI driver took control after two of four planned solves. A lone minus
  followed by blur preserved the current input. A complete edit from -100 to
  -200 N invalidated the old result. One new manual job doubled displacement
  and stress magnitudes and quadrupled strain energy. Its version stayed active.
  Do not count this as a fourth completed automation, recovery during a write
  or an unaided user study.

The live observations establish who authorized and operated each study.
The offline recheck compared the three retained HTML exports with the 45
independent SDK reads (job, saved version, result), checked nodal data and
reassembled the trusses. With JavaScript disabled each export reopened without
network requests at widths 320, 390, 768, 1080 and 1600 px. At a 0.45 mm
limit the independent two-bar check admitted 01/02/04/05/06 at 120 N (selected
06) and only 01/02/04 at 120.12 N (selected 02). The manual jobs were checked
separately. Those two loads belong to separate studies, not a late-write test.

The [bindings](../config/architecture/module-function-coverage-evidence/installed-automation-3106.json)
pin both summaries by SHA-256 after LF normalization. Each receipt binds one
claim to one named scope, owner, paradigm, dimension and grade. The checker
does not authenticate the origin of a file, contact a provider, or reconstruct
a session from the export. Raw local exports are not included in the repository.

## Other new scopes

- **Met, verified execution only:** `workbench-four-client-execution`.
  [Four clients](workflow-receipt-parity-20261227.md) submitted 72 jobs
  (60 completed, 12 deliberately failed baselines) and separately rejected
  four stale first reads without a second submission. Python and Elixir used
  the TypeScript evaluator. `workbench-headless-cross-language` stays open.
- **Open:** `installer-lese-inspection-retry`. One attempt lacked confirmation.
  It did not establish why. Reproduce loss of focus, retain the failed visit
  with no write, retry the same intent explicitly, then deliver the old receipt.
  Only the new inspection may authorize one handoff. A fresh study is not a retry.
- **Open:** `hub-lese-cold-model-resume`. In a subsequent
  [installed comparison](installed-optical-cold-resume-3106.md), all three
  apps quit after trial 3. A replacement model on a fresh grant restored
  those rows and added only trials 4–6. Two other studies stopped at 5/6.
  Stale-head rejection and unknown-write reconciliation still need installed
  evidence. The isolated probes do not qualify the remaining scope.

## How to prioritize

The largest concentration of missing grades is GUI automation: 5/20 grades
meet target, leaving 15 of the 27 system-wide grade gaps. The highest weighted
coordinate is still `runtime-engine-solver/validation`: all three grades meet
target, but only 2/6 scenarios do. It needs published physical modes, multimode
recovery, an independent renumbered assembly and a blind beam comparison.
Across all required pairs, numerical validation has 5/5 grades but 3/10 scenarios;
benchmark has 7/7 grades but 1/5 scenarios. Do not infer platform acceptance
from these grades or combine unrelated historical runs.

From the repository root run `make check-module-function-coverage-tensor`
and `make check-test-coverage-posture`. In `tmp/module-function-coverage-tensor.html`,
select a required cell and inspect its open scenarios and dimension grades.
The JSON report's `evidence_grade_calibration.by_dimension` separates those
counts. The [roadmap](../docs/weakness-roadmap.md#current-tensor-status) tracks
the remaining queue. Regeneration checks retained evidence, not live systems.

The [Lese cross-application field guide (Chinese)](lese-ai-native-field-guide-20261227.html)
uses a small [in-memory editing test](../tests/integration/hub-harness-author-vm.test.mjs)
to show how to distinguish a stale edit from an uncertain outcome. It does
not contribute an installed claim.

## Local verification on the recalibrated tree

- In `workers/rust`: `cargo +1.88.0 test --offline --locked -p kyuubiki-script-runner`.
  465 passed, none ignored. CRLF checkout text was accepted; changed receipt
  data, changed scope and reusing one pin for two journeys were rejected.
- With the [test host and solver configured](../docs/tutorial-pwdt-automation.html#leselang-compatibility):
  `make test-integration-leselang` passed 109 tests, none skipped, in 639 s.
  This includes the four title cases: normal, takeover, lost response and a
  response from another operation. The document and transport interruption
  were synthetic; the registered VM and observation bridge ran locally.
- In offline Chromium the map matched the JSON at all 81 required links,
  104 scenario rows and two pinned record references. No page-level overflow
  at 320, 390, 768, 1024, 1280 or 1540 px. No model calls were made during
  recalibration. These checks do not qualify a new platform or lift a gate.
