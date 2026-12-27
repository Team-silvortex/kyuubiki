# Optical support: visible decisions, live progress and manual handoff

2026-12-27 (local), daji 3.10.5 worktree based on `0bd353a2aa386241a4efebdcdd346e3246e61da6`.
This is **verified development evidence**, not installed-provider qualification.
One arm64 Mac, Chromium, pinned Lese 0.5.1 (`4b6811bfbfe26633be40aa3574d4f8f59c853f05`),
two local Rust Agents, an isolated Orchestra and project database. No provider calls
in this regression. Planner replies and desktop IPC are fixtures; actual Lese
execution, saves, job requests, Agent solves, browser readback and downloads are not.

## What changed the decision

Two bars from (0, 0, 0) and (0, -H, 0) to (320, 0, 0) mm, respective areas A and B,
E = 69 GPa, both bases fixed, tip fixed in z only. Downward tip load.
Limits: peak displacement magnitude <= 0.45 mm and peak stress magnitude <= 50 MPa.
Minimize member volume **among these six**. Compare unrounded values.

| ID | H mm | A mm2 | B mm2 | Volume mm3 | 120 N mm | 120.12 N mm | 120.12 N MPa | v1 / v2 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| 01 | 190 | 10 | 10 | 6921.5588 | 0.416848547 | 0.417265395 | 23.528087 | pass / pass |
| 02 | 190 | 10 | 9 | 6549.4029 | 0.443775736 | 0.444219512 | 26.142318 | pass / pass |
| 03 | 190 | 9 | 9 | 6229.4029 | 0.463165052 | 0.463628217 | 26.142318 | fail / fail |
| 04 | 190 | 9 | 10 | 6601.5588 | 0.436325334 | 0.436761659 | 23.528087 | pass / pass |
| 05 | 188.25 | 10 | 9 | 6541.3894 | 0.449912276 | 0.450362188 | 26.322214 | pass / fail |
| 06 | 188.226 | 10 | 9 | 6541.2799 | 0.449997649 | 0.450447647 | 26.324707 | pass / fail |

At 120 N the minimum feasible volume is 06. At 120.12 N only 01, 02 and 04
pass; 02 wins. The first margin of 06 is only 2.35 nm. This +0.1% perturbation
tests numerical and presentation boundaries, not real manufacturing tolerances.
The isolated reader's largest absolute displacement difference from the two-bar
closed form across the 12 archived versions was 2.78e-16 mm. This is a check of
this linear example, not general solver accuracy.

## Evidence boundaries

- Prior native baseline `native-harness-TcTfV1`: gpt-6.3-astra, 7 provider calls,
  21.141 s summed model time, 6 jobs at 120.12 N. The model chose the designs;
  the host composed Lese. The separate model-authored attempt rejected two
  programs and wrote no jobs. Old preview selection lingered for up to 133 ms.
  Neither attempt certifies the revised UI or autonomous program recovery.
- `harness-live-tlyl75`: Chinese scripted Lese replies, 10 planner fixtures,
  including a rejected over-budget program before effects, its correction and
  a rejected choice of 05 before choosing 02. 30.092 s, 6 jobs, 24 job receipts,
  1,667 sampled animation callbacks and 108 distinct state samples.
- `harness-live-bIMMCG`: English decision fixtures, host-generated Lese, front
  projection instead of top. 30.233 s, 8 replies, 6 jobs, 24 receipts, 1,678
  callbacks and 105 state samples. Front collapses the two base nodes visually;
  the view follows the requested projection, not an automatic view substitution.
- Each pass exercises 18 inspections. Odd trials select the loaded tip, change
  view and focus. Even trials select all constrained nodes (including tip z),
  request isometric view and focus. SVG highlights, editor selection, visible
  values with units and saved identifiers agree. No previous selection at the
  next preview. Rejecting 05 leaves 06 visible; accepting 02 restores 02.
  A separate check in `harness-live-10PYbx` verifies the explicit viewing label
  when an earlier design stays visible during another check.
- Progress is compared against deliveries to this browser by job and version,
  not another poller. Both passes observed nonterminal progress for six trials.
  The test delays terminal reads; queued is not solving. The English run sampled
  solving at 70%; not all short-lived stages paint. Callbacks are not a video,
  and distinct samples do not prove every compositor frame.
- `harness-live-k1gSO0`: six separate projects. Delay delivery of the completed
  v1 poll, take control, save and solve v2, then release v1. The current input,
  result and selection stay with v2. This simulates late delivery, not process
  termination or an Agent cancellation. All six files retain both versions.
  A seventh export substitutes the v1 result in the v2 read: only the eligible
  v1 result is included and the export is flagged partial. A clean retry exports
  both. Fresh empty-library reopen: seven files, zero project writes or solves.
- Rechecked the exact same files after the reader fix (`harness-reopen-v1Vlr3`).
  Removing only the first checkpoint of 06 while leaving its result in the
  in-memory copy clears the previous readings and produces an error. Reopening
  the correct file with the same name restores the exact node IDs and readings.
  Summary-only extracts without a version ledger and partial exports with no
  attached result for an unavailable job remain readable.

## Pause is not a manual takeover

At the first visible Lese selection receipt (01, joint 2), the foreground
listener used to revoke the camera visit when the operator clicked Pause.
That left one real saved solve, no next action and an unconfirmed viewport
(`harness-live-LnIcU7`). Filtering only the inspector pause button fixed
that exit, but left just 100 ms before rotation in `harness-live-CK9kQb`.
Restart the 350 ms viewing interval, not the camera action, after a pause.
This does not renew the grant or extend the foreground lease.

| Run | Resume | Paused | Resume to rotation | Job receipts | Solves | View actions |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| `harness-live-5VpH2f` | Enter | 749.9 ms | 465.4 ms | 25 | 6 | 18 |
| `harness-live-kiMkJI` | click | 785.2 ms | 433.4 ms | 23 | 6 | 18 |

These two runs use the same explicit fixtures as their uninterrupted controls.
All four exports were separately decoded and reopened. Across 24 unique job
IDs and 24 distinct model versions the inputs, nodal readings and peak metrics
were identical per trial. Compare `outputs/harness-live-tlyl75/cross-run.json`.
Separate macOS WKWebView probes observed four handoff receipts, five project
reads, one editor load and zero writes; the occluded guided-editor probe stayed
at `waiting_visibility` with no projects, jobs or model calls. These probes
are not the three installed applications or an optical study on WebKit.

Separately the system WKWebView opened each of those four HTML exports and
the prior native baseline at 1,280 and 390 px, with page scripts disabled and
a nonpersistent data store. All ten reads showed six rows with units, selected
02 and matched the archived project, job IDs and HTML digest; no resources
loaded, nor horizontal overflow on expanding the JSON. The five reports cover
30 distinct jobs, not 30 new solves. See `wk-readback.json` and the local
`wk-audit.swift` probe next to the summary in `outputs/harness-live-tlyl75`.

## Shared editor regression: guided beam

The initial eight pause/resume scenarios (`guided-beam-tiISsf`) stopped after
the first solve without a model call. This was a message mismatch, not network
loss. The editor passed a raw reading to the request port, replacing its typed
decision request. The Hub already holds the verified reading and proof from
the previous confirmed step. The scripted path still receives the reading for
its resize card; only the guided path now asks for the default typed request.

- `guided-beam-gCv1aG`: one fixture decision, two real solves on different
  local Agents, unchanged -3 N at 200 mm span. The 4 mm section produced
  -1.811594 mm and 18.7500 MPa, the 4.9 mm section -0.985491 mm and 12.4948
  MPa. Hub's native writer exported the two verified records; independent
  Chromium reopened `fixture/beam-editor.html` at 1280 and 390 px, offline.
  SHA-256: `05155858506bd3b45d7fa0419142713332b6b0bf89bcff1b563b89cbc473827b`.
- Two intermediate suites failed a stale "still executing" assertion and then
  an incorrect expectation that an already acknowledged save stay uncertain.
  `guided-beam-2irsal` passed all 22 interruption cases with Lese enabled
  (six explicit Lese progress observations). Both delayed writes initially
  show the corresponding unconfirmed action. After release an acknowledged
  model save clears that notice, whereas job submission alone never verifies
  a result. Independent reads found the old -3 N record and the editor kept
  the new -5 N draft. Dropped acknowledgements never triggered another write.
- `guided-beam-QVadxQ`: in a separate real-time run started before the guided
  decision fix, pause at V1 lasted 891.270 s until grant expiry. One solve,
  three writes, zero model calls, no resume or automatic export. The test
  intentionally stops before the decision and cannot prove that handoff.

## Reproduction

Use the repo's frontend and desktop test prerequisites, local Rust Agent, web
dependencies and a matching Lese checkout with its test binaries built. Point
`KYUUBIKI_LESELANG_ROOT` at that checkout. Run at repository root:

```sh
make check-desktop-shared
npm --prefix apps/frontend run build
node tests/integration/hub-harness-optical-follow.mjs --authored --zh --hold-result --reject-limit
node tests/integration/hub-harness-optical-follow.mjs --front --hold-result --reject-limit
node tests/integration/hub-harness-optical-follow.mjs --takeover
node tests/integration/hub-harness-optical-follow.mjs --authored --zh --hold-result --reject-limit --pause-inspect
node tests/integration/hub-harness-optical-follow.mjs --front --hold-result --reject-limit --pause-inspect
node tests/integration/hub-harness-optical-follow.mjs --authored --retry-syntax --front --hold-result --pause-inspect
node tests/integration/hub-harness-optical-follow.mjs --authored --retry-syntax --zh --hold-result --pause-inspect
node tests/integration/hub-harness-optical-follow.mjs --authored --stop-on-syntax --front --hold-result
node tests/integration/hub-harness-optical-follow.mjs --authored --stop-on-syntax --zh --hold-result
node tests/integration/hub-harness-live.mjs --all
node tests/integration/hub-guided-beam-live.mjs
node tests/integration/hub-guided-beam-live.mjs --interruption
node tests/integration/hub-guided-beam-live.mjs --wall-expiry
```

For any completed six-trial run set `KYUUBIKI_STUDY_RUN` to its new directory
basename and `KYUUBIKI_HARNESS_CASE=optical`. Export once into the fresh output
directory, then reopen independently:

```sh
cargo test --locked --manifest-path apps/hub-gui/src-tauri/Cargo.toml native_export_from_study_receipts -- --ignored
node tests/integration/hub-harness-reopen.mjs "outputs/$KYUUBIKI_STUDY_RUN/optical"
```

The full live suite (`harness-live-SpReyA`) passed 37 scenarios, including
Escape during a paused selection: one planner reply, one completed solve and
three writes, with no next camera command. The foreground checks also passed 639
desktop tests, 2,581 frontend tests with the two opt-in service cases run and
passed separately, five archive UI tests and 75 native unit tests. Opt-in native
tests are not counted in that 75. The live-only cases are not release evidence.

## Local artifacts

The generated files below are ignored by Git; paths are relative to this checkout.
Job IDs and report hashes change on a fresh run. Use `optical/frames.json` and
`optical/receipts.json` for the trial timeline, and `takeover.json` and
`readonly.json` for version pairs and the empty-library assertions.

```text
9b2179f00e09e33938c1daa2cdaea08a4c36ff087b6982d29465469aa5d2abbd  outputs/harness-live-tlyl75/optical/harness-study.html
a71fa79097f66292564fa8faf2e0d1ac26db9e7639eadee1a22b9cf7e630ef78  outputs/harness-live-bIMMCG/optical/harness-study.html
5bf2bead959ca710ab364d5124a72b62f93a269302c07ad26878df3e5edb1951  outputs/harness-live-k1gSO0/optical/T1.kyuubiki.json
3625197d2d47ee36ba91b88cbca50307957984a734422e11bb79761118c2906a  outputs/harness-live-k1gSO0/optical/T2.kyuubiki.json
d42217371d3dd1fb1c4cae16b0656607a92e9e0d052a9f9ebc63aa3276e198b1  outputs/harness-live-k1gSO0/optical/T3.kyuubiki.json
d8147dc79da7b3e79bb78f33b092d64336df10cda3f3af1cffa64f3a5c3c45bd  outputs/harness-live-k1gSO0/optical/T4.kyuubiki.json
65cc6dc9d2c6e1cfb89d443280f04b83c413f89d1374ef9e5a03640805c602b0  outputs/harness-live-k1gSO0/optical/T5.kyuubiki.json
838fa91e3f652bc98e7fe69740ca0d5eb9b907f002628d2ac0bb2662e85115d4  outputs/harness-live-k1gSO0/optical/T6-stale-control.kyuubiki.json
4093faaf3fd4c0384dc3c030df5ce5c1521e61bd863dbe0a87bca493d7d9cc92  outputs/harness-live-k1gSO0/optical/T6.kyuubiki.json
9541c8fb143a3dd6b52e6fa17b2b1b3d6fade4aafe02e7ab40ef302745007d10  outputs/harness-reopen-v1Vlr3/readonly.json
f0f5503c01694c742f5550c443f9a840dc69de67fd02dddfaddc4a916b01f68f  outputs/harness-live-5VpH2f/optical/harness-study.html
8f08cdfa2b851588002b2431fd6e88e599531252e4f565fab9eef0429ceedd91  outputs/harness-live-kiMkJI/optical/harness-study.html
```

## Regression after the result-window fixes

With the production frontend rebuilt, the same authored fixture (Chinese,
hold result, reject limit, pause inspection) passed again in
`harness-live-htZLvN`. The two **local** Rust workers completed jobs
`d67937c2ff44b450`, `6b1b3c825c1473e1`, `fe58c57c06e375cb`, `7b905d61101bb583`, `a8db5700c829d2fd`, `cb7293ff2ec3a15f`
for project `93d0a4fdd01d18e8`. The 30.994 s run includes deliberate holds:
18 view steps, 108 observed states and 23 job receipts. All six jobs had
nonterminal receipts. This run showed queued, preprocessing and partitioning;
it did not observe an intermediate solving percentage. The native exporter
produced `optical/harness-study.html` (SHA-256
`89b0dead5d943c98faddf73575ee5d99659a8de17a9597d50d583384182b7a37`).
Independent, offline Chromium readback matched all six jobs and selection 02.
The same export was opened locally in a nonpersistent macOS WKWebView at
1280 and 390 px. All six visible rows, units, title, project ID and job IDs
matched the report, with no embedded active content or network resources.
This checks the exported file, not a rerun of the installed application.

A separate takeover run (`harness-live-mukiu3`) used 12 other jobs:
both revisions of each design. Designs 05 and 06 alone crossed the limit.
All six complete archives and one intentionally incomplete control were
reopened against an empty library with zero project writes or new solves.
An attempted HTML check of the takeover directory failed with ENOENT:
takeover produces project archives, **not** a study report. For the HTML
test, use the completed study directory above, not the takeover directory.
The [separate window checks](workflow-receipt-parity-20261227.md) cover
wrong-page and wrong-value rejection, repeated manual takeover and the
multi-selection viewport. The three sets of job IDs are not interchangeable.

## Handoff after a draft edit

2026-12-27 local, same development branch and runtime isolation as above.
In a four-page browser session a delayed **successful** Save As response
replaced a newer human name and attached the old model to an unbound draft
(`checkpoint-windows-gHJPtn`). Opening a pending save also replaced a newer
edit made during receipt lookup (`drzFHn`) or the version fetch (`a9zau9`).
The server commits were valid. Applying their contents to a modified editor
was not. The editor now tracks input revisions separately from project
membership, view changes, progress, catalog and journal ownership. This
prevents a late adoption, not the write. A change followed by reverting to the
same value still retires the old editor operation.

### Multiwindow receipt check

Run `node tests/integration/workbench-checkpoint-multiwindow-live.mjs` after
building the frontend and the isolated service prerequisites above. It uses
four simultaneous Chromium pages in a shared context, real loopback HTTP,
a private SQLite store and a new page after closing all four. It holds real
HTTP deliveries, not the underlying commits. It observes editor fields,
selection and journal entries, then compares the final server bundle.

- `checkpoint-windows-7gti7q`: project `c10336c7810a3c49`, two same-name model
  creates, versions `74840cf80ab8789c` and `b56dcfd66820a7df`.
  The late first reply preserved the new name and unbound selection. Both
  stale recovery operations were rejected. The second pending entry survived
  close/reopen and both deliberate edits during recovery. Only explicit Open
  selected the second version; acknowledgement left zero pending entries.
  No checkpoint POST occurred during recovery.
- Toolbar controls: navigating from the library to the model editor kept the
  1.2 m save eligible. Editing to 1.7 m or editing then reverting to 1.2 m
  retained the manual draft without adopting the late version. Each control
  produced one real 1.2 m checkpoint.
- Append control: a held version write committed against its original base,
  but did not bind the operator's 1.7 m input. Explicit Save As created a
  distinct model. The three version IDs are
  `e9d930e8057797d4`, `bd5ec1a116c63575`, `63716dcdc4b93fc0`
  (1.2, 1.2 and 1.7 m). Eight model/version POSTs in total across the
  five isolated projects, including the two original creates above.

The multiwindow cases use the default axial bar to isolate save semantics;
they do not claim a crash of an installed application. All 11 separate Rust
`checkpoint_journal` unit tests passed. Neither exercise replaces an installed
macOS WebView interruption trial.

### Six designs on the guarded editor

A clean run of `--authored --zh --hold-result --reject-limit --pause-inspect`
(`harness-live-NAvEOA`, project `84058e286c91c591`) and a separate
`--takeover` run (`harness-live-4Tpvc1`) verified 18 distinct job IDs.
The first run sampled 114 state changes over 2,064 animation callbacks,
24 poll/submit receipts and 18 view actions. The table reports only the
nonterminal stages **visible** per trial. The z-constraint at node 2 makes
it part of the constrained set as well as the load point. All six previews
were clear of the preceding selection. Final handoff deliberately returned
to design 02 at default isometric zoom with no temporary node selection.

| Design | Job at 120.12 N | Visible stage (%) | Selected nodes / view before handoff | Separate 120 N / 120.12 N takeover jobs |
| --- | --- | --- | --- | --- |
| 01 | `49e6353a70e89503` | queued:0 | 2 / top | `6860db21afd3e088` / `8e06f816da72cc4e` |
| 02 | `b48d3c819d3ce805` | queued:0 | 0,1,2 / iso | `635acbe25dbe6188` / `b10852625dd157a0` |
| 03 | `e3e2d72b1b165985` | queued:0, postprocessing:92 | 2 / top | `3478784c599ff124` / `ba3d182c1a5dc1e5` |
| 04 | `a29bcef91e1b7f8d` | queued:0, partitioning:25 | 0,1,2 / iso | `30d7231293421fd3` / `39f0ff63f247db18` |
| 05 | `0ef2924c1dc9ee8a` | queued:0, solving:70 | 2 / top | `6d31303fd03768a9` / `5abeb59ccedd638e` |
| 06 | `3a9033d2a2c0fb15` | queued:0, solving:70 | 0,1,2 / iso | `4345c58a495f5229` / `a6cdde32825ba0e0` |

All six before/after projects reopened in an empty library, plus a negative
control, with no project write or solve. The six current readbacks agree
with the independent study. Hub's native HTML export (SHA-256
`fadfb6f9c1c34b73bce9ab580806d4858ca54bb901223a2520648881091d8535`) matched the
six IDs in offline Chromium and nonpersistent macOS WKWebView at 1280 and
390 px. These were deterministic planning responses, not new model API calls.

### Matching the earlier provider's inspection angles

A separate `--front --hold-result --reject-limit --pause-inspect` run
(`harness-live-LLzDpp`) used eight deterministic replies, including a rejected
selection. The host generated Lese as in the earlier provider baseline. This
was **not** a provider replay: it used six new jobs and added a pause and a
negative check. Six submissions plus 18 job reads were matched by job and
version. All six inspections reproduced the requested nodes and angles; the
largest absolute difference in focus zoom was below 1e-12.

| ID | Earlier provider job | New local job | Prior preview lag (ms) | New stale / distinct preview states |
| --- | --- | --- | ---: | ---: |
| 01 | `81e985fceb465ba6` | `7413ea7c8738a1a6` | 0 | 0/1 |
| 02 | `5dd71e97849fa105` | `0cbfeaea82fcb280` | 43 | 0/2 |
| 03 | `64c998e2a68620a8` | `7ab61550bea192c2` | 66 | 0/2 |
| 04 | `32f3964f1b80054e` | `7edcb6b90e00cb64` | 99 | 0/1 |
| 05 | `034b4cdc1e9f2a8b` | `96c6a8a95a4ac7ba` | 113 | 0/1 |
| 06 | `d8d290cb2ac566b4` | `4a28bb400bd4be48` | 133 | 0/1 |

The browser sampled 104 states over 1,364 callbacks. The preview check
counts distinct observations, not latency in milliseconds or all compositor
frames. In front projection the two supports still coincide by design.
Both runs returned to 02. The old final zoom equaled 06's last focus zoom
(1.252893); the new handoff was isometric at 1x with an empty selection.
The new offline readback differed from the older audit by at most 1.67e-16 mm
and 1.07e-14 MPa. All six pass/fail decisions matched. Chromium and macOS
WKWebView independently read the same six IDs in the exported HTML
(SHA-256 `56573d5b4391141685975685e8e520d3696b8e8bb486aebfbb7b937beb4b8b3a`).
The accompanying seven checkpoint, library and handoff suites passed 189/189,
with no skipped tests.

### Recover one rejected revision or stop without selecting

In these four **fixture-planner** cases Hub checked the driver pair and
rejected one proposal with too many fields before any project operation. After
three successful trials a malformed revision used a positional `bind` instead
of a named argument. The pinned stdio VM returned `syntax rejected` before
the first effect. Only that exact error for a fresh Hub proposal with zero
effects is mapped to a syntax admission failure by the test carrier. This is a
function-index hint, not a line number; native parser line and column
diagnostics still take precedence. Unknown transport failures are not retried.

The retry card kept all three verified results, the previous program,
three remaining solves and one fewer available call. Across this rejection
the editor kept 7 writes, 3 checkpoints, 24 Workbench visits and the same
third job/version. The error created no extra visit, job or project. Two
fresh studies exercised each branch (18 distinct jobs in total):

| Replies | Locale / trial-3 projection | Output folder | Third job retained | Actual jobs | Outcome |
| ---: | --- | --- | --- | ---: | --- |
| 10 | zh-CN / top | `harness-live-oHFzg2` | `421ddefca4ba0794` | 6 | 02 selected |
| 10 | en / front | `harness-live-bqucH2` | `82736c4d5b79f1fc` | 6 | 02 selected |
| 7 | zh-CN / top | `harness-live-hCrtsr` | `acb4dab227705931` | 3 | Stopped, no export |
| 7 | en / front | `harness-live-uQa2CC` | `95578c6dcde35f38` | 3 | Stopped, no export |

- One corrected reply: 18 inspection steps, 64 total Lese visits and 23
  browser job responses in each completed run. Hub exported the two reports;
  both were reopened in offline Chromium and WKWebView. HTML digests (SHA-256):
  `9b101438f31a5cbd93e7b5d2f1b15f4005f8fea5c3409be4b27a1b2ec95e2786` (zh-CN),
  `9dbca5ae24415e841e61dc7fdbb380ae7ece966f5745e4186745fd62a11f4d54` (en).
- Repeating the error: no fourth submission. Hub identified the missing
  colon rather than exposing a raw issue tag. Workbench distinguished the
  interruption from a completed job, identifying trial 3 only while the
  visible job matched. No final selection, unconfirmed-write banner or
  successful report. See `optical/stop.json`, `hub-stop.png` and
  `syntax-stop.png` in the respective optical directories.
- The first English regression exposed the unformatted diagnostic
  (`harness-live-BO9Zix`). The Chinese stop case exposed the ambiguous
  “checked / incomplete” label (`harness-live-jF5iKK`). A later Chinese
  check expected English word order (`harness-live-aeN899`); the corrected
  test now requires the full localized phrase. No budgets or decision
  criteria were changed. This is not evidence of autonomous model correction.

The exact sixth and seventh fixture replies in `harness-live-oHFzg2`
were also parsed offline with the pinned Rust `leselang_syntax` library.
The first diagnostic was `LSE1106:5:20`; the corrected revision parsed
without diagnostics. Passing that classification to the repair card and
both Hub languages gave the same location and missing-colon reason.
The stdio test uses a fallback function index, not this precise location.
This individual parser and label check is not a native GUI run.

### Development checks after the handoff changes

- `harness-live-408Fky`: all 37 opt-in scenarios passed against isolated
  workspaces. The 17 positive cases cover scalar, coupled and spatial work;
  20 controls exercise takeover, invalid readback, late or lost replies and
  journal availability. A failed **study** is the correct outcome for e.g.
  a stale selection. A missing save journal stopped creation with zero writes.
- The production frontend build, typecheck and file-size guard passed. Default
  frontend suite: 2,609 passed, 2 service-dependent skips. Both service cases
  had separate positive runs (SDK parity, migrated axial bars); they are not
  counted as part of the 2,609. The seven GUI groups above are separate.
- Hub smoke + authored VM + readback tests: 245 passed. Cached native test
  binaries passed three Lese checks per shell (nine total), not install tests.
  Do not add these to earlier overlapping suites to estimate coverage.

### Follow-up on the provider gate

The original development tests did not verify an installed provider. The
[separate 3.10.6 runs](installed-optical-3106.md) used the installed Mac
apps, one grant per study, model-authored Lese, per-job SDK readback and
offline reopening of the corresponding HTML. They did not inject the
delays or faults in this report or collect the same per-frame trace.

For a separately authorized Mac development trial, use an isolated candidate
with the current assets and `KYUUBIKI_HARNESS_TRACE=1 node tests/integration/hub-harness-macos.mjs --manual`.
This command is interactive and builds a **candidate**, not an acceptance of
the daily installation. The operator must configure the model in the isolated
Hub, enable model-authored Lese, confirm the six designs, constraints, allowed
actions and cost, and approve in the UI. Provide the table as input data, not
executable programs or reference answers. If the model proposes other inputs,
evaluate them separately; do not silently relabel them as the same six.

Use `frames` for a trace and `check` for independent job readback before
closing the trial. Match the build, calls, script provenance, saved version,
selected trial, node highlights, view and job IDs within **that one run**.
Export from Hub, preserve the report alongside the readback and use
`node tests/integration/hub-harness-reopen.mjs outputs/native-harness-XXXXXX readback-N filename.html`
with that run's actual names. Use `stop` to close the isolated trial.
Do not retry an unconfirmed write. Stop and reconcile the project first.
