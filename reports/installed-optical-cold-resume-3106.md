# Resuming a six-trial study after quitting all three apps

**30 December:** [Six solves persisted without a selection](#30-december-repeat).
A [separately approved final call](#decision-only-recovery) on that same
project later selected #6, with no new solve. In the **27 December** run
below, the first approved continuation after reopening the apps selected #6.

**27 December 2026, macOS arm64.** One installed run finished: Sol solved
trials 1–3, the three desktop processes exited, and Astra solved only 4–6.
The two earlier studies both stopped at 5/6. These are independent projects,
not three attempts on one bookmark. None of the incomplete projects was replayed.

This is a local 3.10.6 candidate with the continuation changes, not the published
baseline, a new release or a reliability rate. Orchestra, the frontend and
two Rust Agents remained up on **one Mac**. Closing desktop apps is not a
backend crash, host restart, power cut or mid-solve failover.

## Operator path

Open **Hub → Home**. For a controlled repeat, expand
[Quit all three apps after trial 3](../docs/tutorial-first-research.html#optical-cold-handoff)
and use its fixed six-row brief. No worked program or suggested winner was supplied.

1. Open **Review plan**, select **Let the model write Lese scripts** and
   **Pause after trial 3**, then approve. Installer checks availability.
   Workbench saves and solves the proposed trials. On the saved screen,
   record the project ID and the first three job IDs. Do not treat this
   screen as a final selection.
2. Quit Hub, Workbench and Installer. Verify the three processes have
   exited. Reopen just Hub, select **Resume study** for that project,
   choose a different available model and **Approve & resume**. Do not
   paste the brief again. A bookmark is not a standing grant.
3. Check that the first three rows are restored, not re-submitted. After a
   verified finish, save HTML. Reopen it offline and compare its project,
   six job/version pairs, full inputs, readings and selection against the
   job and version services, not just the headline.

The project holds the original brief, bound Lese sources, readings and
sanitized usage. The local bookmark contains only project ID and digest.
Workbench reads the saved jobs, current versions, script revision and pending
save state before model contact. The replacement receives the current cards,
original task, verified inputs and measurements, and the last verified Lese
proposal for syntax. Prior chat, grants and unverified drafts do not travel.
It writes fresh drivers. Reading the checkpoint does not execute its code.
The [isolated harness](../tests/integration/hub-harness-cold-resume.mjs) checks
message shape; this run did not inspect provider-side memory or raw traffic.

## Installed comparison

Project `d82dd8b027fb35fa`, runtime `3.10.6-cold.2`, OpenAI Chat Completions
through the Hub connection. The cap across both approvals was **10 calls
and 6 solves**, including authoring and local corrections. The timings sum
per-request measurements, not the wall clock or an invoice.

| Stage | Model | Calls | API time | Input / output tokens | New solves |
| --- | --- | ---: | ---: | ---: | ---: |
| Blank project | `gpt-6.1-sol` | 5 | 40.644 s | 11,957 / 1,965 | 3 |
| After restart | `gpt-6.3-astra` | 5 | 24.145 s | 16,968 / 1,407 | 3 |
| Total | | 10 | 64.789 s | 28,925 / 3,372 | 6 |

At 15:24:34 UTC there were no Hub, Workbench or Installer processes. All
three reopened with different process IDs. The third job finished before
15:23:45 UTC; the fourth was created at 15:27:52 UTC. The shared candidate
library already held five completed jobs from another study. Its totals of
8 and 11 are **not** the test counts.

| Trial | Job | Version | Displacement (mm) | Stress (MPa) | Volume (mm³) |
| ---: | --- | --- | ---: | ---: | ---: |
| 1 | `169b71373a063056` | `2b903ce3acb1173e` | 0.416848547 | 23.504582 | 6921.558813 |
| 2 | `de4f1a0efd7df1bb` | `1d25f0c6d939d98e` | 0.443775736 | 26.116202 | 6549.402932 |
| 3 | `90ffcb9fb47af780` | `7f60de9dc1a32a4e` | 0.463165052 | 26.116202 | 6229.402932 |
| 4 | `bbbf21f8397e87f4` | `2535238cd5ff4977` | 0.436325334 | 23.504582 | 6601.558813 |
| 5 | `e006626d11f893da` | `5742a15eadefd8c9` | 0.449912276 | 26.295918 | 6541.389391 |
| 6 | `0fc70a20fd6d9d5a` | `2865d68203675331` | 0.449997649 | 26.298409 | 6541.279874 |

Each row had a distinct saved model, version, completed job and result.
The before/closed snapshots matched. The final bundle retained all original
rows, including inputs, results, script sources, GUIDs and bindings. The
script set went from 6 entries at revision 1 to 17 at revision 6: an
exclusive claim, the two new drivers, three proposal/receipt pairs, then
the final program and selection. A fresh read of each job and saved version
matched the project bundle. The [independent check](../tests/integration/hub-harness-cold-audit.shared.mjs)
reconstructed both bars. The maximum tip magnitude difference was
2.78 × 10⁻¹⁶ mm and the maximum free equilibrium residual was 1.71 × 10⁻¹³ N.
This validates agreement for these synthetic inputs, not physical accuracy.

All six view receipts recorded loaded-node selection, the requested odd/even
top or isometric view and focus. The installed Workbench ended on **#6**,
node **n2**, job `0fc70a20fd6d9d5a`, 0.4499976 mm and 26.29841 MPa.
The final screen and receipts do not establish uninterrupted rendering
of every intermediate frame.

Trials 1, 2, 4, 5 and 6 passed. Trial 3 used less material but exceeded
the displacement limit. **#6** is nominally smallest among the passing
rows, with only **2.35 nm** of displacement margin. That is not a
manufacturing recommendation. The result agrees with the
[uninterrupted 120 N reference](installed-optical-3106.md#two-loads-six-fixed-designs).
No 120.12 N solve was run in this comparison.

[![Offline Hub report showing restored and new trials](../docs/assets/screenshots/optical-cold-handoff-3106.png)](../docs/assets/screenshots/optical-cold-handoff-3106.png)

The original HTML reopened in isolated Chromium without JavaScript or
network access at 1280 and 390 px. Its visible facts and embedded ledger
agreed with independently read rows. The screenshot above is that export,
not the live editor. Local fingerprints (SHA-256):

| Artifact | Digest |
| --- | --- |
| Hub executable | `89f9990c5e97d5813f1eb7160979f6cf9c346f49e6fa3fefd5a770d1f09e1139` |
| Workbench executable | `e891aa9ada07bebddcb9fb6b467c3fd828d0ae78eecca53768997b6f393190b4` |
| Installer executable | `b28bd718317df308a260fa39ad49ea8a93eb6e4a741359d51fda94a140e12ebf` |
| First six name/source pairs | `05e633fc804e61549721a842d499a719b53f9b2846ba9d1257a2babb0c45270b` |
| HTML | `f39a54adcd247979de297a75a5345a714a5b4d937581ffa512695ae83caab68f` |

## Failures kept separate

- `5d80070c303f319e`, cold.1, Astra → Sol, 4 + 5 calls. Two trial-6
  proposals failed locally (LSE1106, then LSE1107). Five jobs, no sixth job
  and no final report. This earlier build saved the claim, not the new
  source/receipt pairs. A leftover Workbench process from an unconfirmed
  Installer visit was also present before quit; both Workbench processes
  exited. That earlier inspection had two model calls and no project job.
  The cause of the missed acknowledgement was not established.
- `dbfc6c956b176ca0`, cold.2, Astra → Sol. Five jobs. The project retained
  13 script entries through trial 5, revision 4. On the eighth call there
  was no readable HTTP response. Delivery and charging are **unknown**.
  No sixth solve, selection, export or automatic replay. This and the
  successful run used the same candidate but do not rank the models.
- Subsequent wording changes for unknown deliveries and unconfirmed writes
  were tested in source, not credited to the installed binary.

## 30 December repeat

New project `3ccbf905fae01fb9`, same three executable digests listed above,
same Mac runtime `3.10.6-cold.2` and six fixed inputs. **The solve handoff
passed; the unattended finish did not.** No prompt re-entry, supplied Lese
program or suggested winner. The original three jobs and the first six
script sources, GUIDs and bindings were unchanged across the following visits.

| Installed Hub visit | Requests attempted | Displayed API time | New jobs | Outcome |
| --- | ---: | ---: | --- | --- |
| `gpt-6.1-sol` | 5 | 54.93 s | 1–3 | Verified and saved; revision 1 |
| `gpt-6.3-astra` after quit | 1 | 7.01 s | None | HTTP 200 for the driver request, then Installer view not confirmed |
| `gpt-6.3-astra` with a separate approval | 5 | 44.37 s | 4–6 | Last planner response unreadable; no confirmed selection |

At 11:56:21 UTC all three GUI processes were absent. Only Hub had reopened
at 11:56:43. The first continuation brought back Workbench and Installer
with new process IDs. The failed inspection neither claimed the checkpoint
nor started a solve. The Services tab was visible afterwards; that does
not establish why the acknowledgement failed. For the separately approved
visit, Hub and Workbench were reopened again, **leaving Installer open**.
There was no second three-app quit between the two Astra visits.

The failed visit's single request was **not** retained in the checkpoint.
Its five original calls plus this request plus the last five attempts
reached the explicitly extended limit of **11**, not the displayed ten.
No more requests were made under that approval. These counts are from the Hub UI and first
checkpoint, not a billing statement. Delivery of request 11, total
tokens and cost are unknown. No provider-side context or traffic was inspected.

| Trial | Job | Version | Local Agent port | Displacement (mm) | Stress (MPa) | Volume (mm³) |
| ---: | --- | --- | ---: | ---: | ---: | ---: |
| 1 | `f63a685a18fcd8e2` | `1e76adf6d436b580` | 5002 | 0.416848547 | 23.504582 | 6921.558813 |
| 2 | `fe44a8716b169626` | `f7777f1d30e01005` | 5001 | 0.443775736 | 26.116202 | 6549.402932 |
| 3 | `24decdf043d67e01` | `05cede6a6e4077b5` | 5002 | 0.463165052 | 26.116202 | 6229.402932 |
| 4 | `4569d24f74f3a825` | `feaf006cb1ead6e1` | 5001 | 0.436325334 | 23.504582 | 6601.558813 |
| 5 | `4cea50293b863ed9` | `bd6ba5dd3f9cf794` | 5002 | 0.449912276 | 26.295918 | 6541.389391 |
| 6 | `c1acf988634bc441` | `7a5a78fb6fba4aff` | 5001 | 0.449997649 | 26.298409 | 6541.279874 |

The library went from 11 to 17 jobs. The same Agent instances advanced
from 6 to 9 and 5 to 8 starts. Independent project, model, version and job
reads matched all six inputs and results. The six proposal texts matched
their receipts, including the 18 confirmed view actions. This is not
frame-by-frame evidence. Independent checks again passed trials 1, 2,
4, 5 and 6 and ranked **#6** first by nominal feasible volume. Workbench
showed #6, **not** a selected result. There was no export at this point.

At 12:03:45 and 12:08:59 UTC the normalized project snapshots matched:
revision 5, 15 bound scripts ending at `Study-receipt-6.lese`, neither
`Study-finish.lese` nor `Study-completed.lese`. Local SHA-256 fingerprints:

- First six script name/source pairs: `a0b1282cf4902165918cb075a7ffe5266a3a08de2839ac661cf1fae4eb28d37b`.
- Final readback (revision and project ID, models, versions, jobs, results, Lese; no export timestamp): `2656c5b051e7e38240299d043a1256587ebe1f19db2c0ad91278af3d47f86862`.

At 13:15:09 UTC, 66 minutes after the second read, a separate read-only
client saw the same digest before and after checking the six jobs, model
versions and models (22 GETs total). Both Agent identities and start counts
were unchanged (9 and 8). There was still no final selection. By unrounded
volume the feasible order is 6, 5, 2, 4, 1; #6 saves only 0.109518 mm³ over
#5 and has 2.35 nm of nominal displacement margin. This is an independent
comparison, not a model decision or evidence of manufacturing tolerance.

**Offline source checks, not another installed run.** Rebuilding the Hub
card from revision 1 recovered trials 1–3, the goal and the last verified
program without the previous conversation. This does not establish the
provider's context. The selection check rejected early finishes at 3, 4
and 5 trials. Only #6 met the objective at six. Workbench verified all
six receipts at revision 5, rejected the old bookmark and caught a swap
of #5 and #6 despite their close values. The independent export audit
now also checks the tutorial's explicit axial stress and least-volume
wording against English and Chinese fixtures. A missing decision still
fails that audit; the fixtures are not an export of this project.

The two new probes below exercise source changes, not the installed binaries:
`installer-unconfirmed` checks the prior project is still identifiable after
one call and zero writes, and `finish-transport` checks that six completed
jobs cannot substitute for a verified selection. Neither probe resolves
the unknown provider delivery or establishes a durable cross-visit spend ledger.

## Decision-only recovery

**30 December, same project `3ccbf905fae01fb9`.** The operator accounted
for all eleven prior attempts and approved one new call only. This was a
new visit, not a replay or a successful response to request 11. The previous
planner was Astra. The replacement was a fresh Sol request, not a
continuation of the earlier Sol conversation.

1. The installed candidate Hub and editor first met a project service
   without `lese_append_heads` on `3.10.6-cold.3`. The UI requested a runtime
   update. The project stayed at revision 5. No model request, reservation
   or new solve was observed. This failure is distinct from the earlier
   unconfirmed Installer visit.
2. With the matching service on `3.10.6-cold.4`, the editor restored the
   same six jobs and the original 15 bound scripts. Hub used the original
   study reference, **All 6 trials saved; only the final choice is missing**,
   **11** prior attempts and **Approve 1 final call**. It did not ask for a
   new brief. The [decision card](../apps/hub-gui/ui/hub-harness-cards.js)
   uses the goal, checked inputs and readings, not old chat, project
   programs or a suggested selection. This describes the client contract,
   not the provider's internal state.
3. The project reserved call 12 before dispatch. The installed Hub recorded
   one `gpt-6.1-sol` request, HTTP 200, **12.815 s**, **2,756 input / 452
   output** tokens. Workbench showed **Viewing the selected trial**, #6,
   job `c1acf988634bc441`, 0.4499976 mm and 26.29841 MPa. The display
   agreed with the saved conclusion, not just the last open row.
4. At 14:34 UTC a read-only client compared the project and its script
   head twice, with individual reads of all six models, versions and jobs
   in between (22 GETs). Revision **7** retained every original job,
   version, input, result, timestamp and the first 15 scripts and bindings.
   Only `Study-decision.lese`, `Study-finish.lese` and
   `Study-completed.lese` were appended. Both Agent identities and start
   counters stayed unchanged at 0 and 0 **from the post-update baseline**.
   The earlier 9 and 8 counters were on different processes.

Hub exported HTML and JSON separately. Chromium reopened the HTML offline
with JavaScript disabled. Its visible selection, six rows, criteria, budget
and embedded JSON matched the independent observation and the separate JSON
file. The [verifier](../tests/integration/hub-harness-reopen.mjs) checked
both 1160 px and 360 px layouts. Playwright WebKit was unavailable locally.
At 14:38 UTC the Workbench source reader, pointed at this installed library
with GET-only access, rejected both ordinary and final-only reuse of the
original bookmark. No second GUI approval was attempted.

[![Offline report: trial 6 selected, six results reused, no new solves and 12 of 12 attempts accounted for](../docs/assets/screenshots/optical-final-choice-3106.png)](../docs/assets/screenshots/optical-final-choice-3106.png)

The report preserves ordinals **1–5 and 12**. Attempts 6–11 count against
the allowance but lack individual archived usage records. This is **not**
proof of twelve billed calls. #6 is the least-volume eligible row, not a
manufacturing recommendation: its nominal margin is only 2.35 nm.

Local candidate fingerprints (SHA-256; no release or remote publication):

| Artifact | Digest |
| --- | --- |
| Installed Hub executable | `1d7d941df57f94891407de87acaa36f0911f138c13118d0364a66c0c22b117b7` |
| Active runtime manifest | `5990e4ef9e14b19b64c4502cde5702982e2b30a08e86e21c5f827b91a11cd524` |
| First 15 script name/source pairs | `58a18733939ca6ade957627c151704643bdb041a6118e8c8ce5d281e64f683cc` |
| Revision 7 normalized like revision 5 | `2ada8d309131e20c3bc64c312f632089b6300b37a9b9b99dfdd89f997eb59bac` |
| HTML | `267c3e6d7987ad67ffbe4feef0f76c4367a9eee425675d1951f76fb05b050105` |
| JSON | `0d3f7cbe8d04555fff5baf61557029d6b5b938964a47c755ae58fb0d5d8c3775` |

## Source regression, 1 January 2027

These two Chromium runs used the 3.10.6.c working tree, a fresh SQLite
library for each scenario, local Orchestra and two real Agents. **Model
replies and desktop IPC were fixtures.** They did not use the installed
library, spend a model allowance or repeat the December 30 final decision.

| Scenario | Independent check |
| --- | --- |
| [120 N, resume after trial 3](../tests/integration/hub-harness-cold-resume.mjs) | Six distinct jobs across the restart. Trials 1, 2, 4, 5 and 6 passed; #6 had the lowest volume. A wrong digest and subsequent reuse of the old bookmark each produced zero requests to the planner and zero writes. |
| [120.12 N, authored scripts](../tests/integration/hub-harness-optical-follow.mjs) | Six jobs and 18 viewport actions. Only 1, 2 and 4 passed. The selected job and version remained #2 when switching between the model and result views. |

Both runners now check the [Lese lock](../config/leselang-test-lock.json)
before launching their services. Both rejected a mismatched checkout. Their
local `lese-version.json` records agreed on 0.5.2 at `a39eaab4` and the
same worker digest. Neither outcome proves cross-machine recovery.

## What remains open

With the [local test prerequisites](../docs/tutorial-pwdt-automation.html#leselang-compatibility)
and `KYUUBIKI_LESELANG_ROOT` set, run from the repository root:

```sh
node tests/integration/hub-harness-cold-resume.mjs
node tests/integration/hub-harness-optical-follow.mjs --authored
KYUUBIKI_COLD_PROBE=superseded node tests/integration/hub-harness-cold-resume.mjs
```

Each isolated run uses disposable data, separate service lifetimes, the
registered Lese VM and two local Agents. Model replies and desktop IPC are
fixtures. Other probes: `race`, `duplicate`, `syntax`, `transport`, `lost-claim`,
`lost-model`, `lost-solve`, `lost-record`, `lost-final`. The superseded probe
edits a saved load to −120.12 N; it must not issue a new job. Concurrent
claimants must not both write new models. A lost response is not evidence
that a write failed. Inspect the authoritative record before deciding what
to do; an old bookmark cannot authorize a replay.

The [recovery requirement](../config/architecture/module-function-coverage-evidence/installed-automation-3106.json)
remains **open**. The installed happy path succeeded, but an installed stale
head rejection and independent reconciliation of an uncertain write have
not been qualified. There is no automatic restart from an arbitrary
in-flight write, and this evidence does not change any release gate.
