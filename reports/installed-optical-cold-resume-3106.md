# Resuming a six-trial study after quitting all three apps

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

## What remains open

With the [local test prerequisites](../docs/tutorial-pwdt-automation.html#leselang-compatibility)
and `KYUUBIKI_LESELANG_ROOT` set, run from the repository root:

```sh
node tests/integration/hub-harness-cold-resume.mjs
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
