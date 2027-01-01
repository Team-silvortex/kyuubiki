# Coverage tensor: change one condition and hand the task back

**29 December 2026.** Local development tree based on
`3c78965e6de751c43a7d5c4166ab6ddcb1196a36` (daji 3.10.6.a).
This includes uncommitted work. It is not a run of the 3.10.6 installation.

## Calibration

Rebuilding the [December 28 baseline](tensor-recalibration-20261228.md)
reproduced all 32 open coordinates. Comparing the two JSON reports by
scenario ID, owner, paradigm, achieved grade, target and pass state found
no changed or missing scenario. All 81 sets of dimension grades match.
We kept 13 modules, 12 paradigms, the release profile and every prior gate.

| Measure | December 28 | December 29 |
| --- | ---: | ---: |
| Required coordinates at target | 49/81 | 49/81 |
| Required dimension grades at target | 193/220 | 193/220 |
| On the unchanged 108 scenarios | 63/108 | 63/108 |
| On the active list | 63/108 | 63/109 |
| Grade only / scenario only / both missing | 3 / 20 / 9 | 2 / 20 / 10 |
| Proven claims / registered claims | 527/541 | 529/543 |
| Open P0 / P1 coordinates | 25 / 7 | 25 / 7 |

The two additional verified claims apply only to Hub product UX and
Workbench file recovery. The new installed scenario is open. Workbench
GUI automation moves from position 18 to 13 and now lacks both a scenario
and grades. Across the four GUI owners, 11/14 scenarios and 5/20 grades
meet target. No source check was promoted. The top three priorities are
unchanged. Release remains **blocked** with a separate P0 usability gate.
The 46 unqualified scenarios overlap the 32 coordinates; do not add them.

Reproduce the registry with `make check-module-function-coverage-tensor`.
The [Rust handoff tests](../workers/rust/crates/script-runner/src/module_function_tensor/study_handoff_tests.rs)
check that file and takeover claims cannot confer the new qualification.
Binding the retained takeover receipt to a second scenario was rejected
in a local copy of the registry, even though its axes and grade match.
All 69 tests in the local script runner's `module_function_tensor::` group
passed. The registry checks evidence references; it does not run the apps.

## What belongs to whom?

A file can have been created without being the file the person now wants
to inspect. A view can close before its save has settled. A user can change
one decision without taking responsibility for every remaining step.
These are separate assertions. The first two have new local evidence. The
last one remains an [installed acceptance requirement](../config/architecture/module-function-coverage-evidence/desktop-document-ownership.json).

## Reproduction and limits

The following checks used isolated Chromium, real UI modules, synthetic
documents and controlled host replies. The file dialogs and storage replies
do not exercise native installation or an external project library.

| Boundary | Observation before correction | Verified behavior |
| --- | --- | --- |
| Hub open | A delayed selection, cancel or error could affect a newer path, focus or message. Translation could restore an old hint. | A new choice retires the earlier picker, even after A to B to A. A later ordinary choice still works. |
| Hub history | Both the recent-path button and restore-action button could silently return to A, then a late chooser selected an unrelated file. | Both now notify the same observers as typing. In a full Hub preview, restoration selected the recorded path without rerunning the action. |
| Hub create | A to B incorrectly announced selection; A to B to A replaced the field. A direct create could add a suffix after reselection. | Record the confirmed path once. Keep the newer choice and do not jump to inspection. Normal creation still selects the confirmed name, including when history storage fails. |
| Workbench draft | Two requests could use the same proposed filename after the editor changed. | Preparation is cancellable. Once dispatched, a save holds the name until its host replies; only the current view can use that reply. |
| Session, input and result files | After closing the first view the next view could dispatch a second same-name save. Changing the action alone did not make the controls show this. | Only that name on that document port stays busy. Other files and review remain available. A previous reply cannot change the new stop point from 2 to 3, announce success for the new view or retry on its own. |

This is exclusion by **document port instance and proposed filename**, not
a filesystem lock, path alias detector or crash journal. A browser download
request is not a saved-file acknowledgement. Reopening a panel during a
delayed reply is not a process restart. The Hub re-selection checks use
input notifications; a changed raw value is also checked on return. Two
silent assignments that restore the same value without any event are not
observable. The full Hub preview used a disposable local copy and a fixture
in place of native IPC; it made no request to a running installation.

The [test guide](../tests/integration/README.md) gives the commands for the
[Hub selection](../tests/integration/desktop-offline-selection.test.mjs),
[session](../tests/integration/workbench-ui-checkpoint-documents.test.mjs)
and [handoff](../tests/integration/workbench-ui-handoff-documents.test.mjs)
panels. An initial 397 checks did not catch two silent changes via the Hub
history buttons. Both new cases failed before the fix. The updated 39-file
suite passed with Node test concurrency 1 and 3: **399 identical test names
in each**, zero failed, skipped, cancelled or pending. These are the same
tests, not 798 independent checks. They include the 18 recorded reproductions
of ownership and feedback errors; that is not a count of distinct root causes.
Both runs enabled `KYUUBIKI_STUDY_SDK_FILE_CHECK=1`: Rust read the actual
browser download as paused revision 1, one of three entries resolved. An
inconsistent revision was rejected without a summary. No running service,
live model, model billing, solver or device was required for this file check.

![Synthetic session paused at one of three entries; a new stop at two while the old receipt is still saving](../docs/assets/screenshots/handoff-pending.png)

The screenshot is from an isolated 396 px-wide browser fixture. It shows
the next stop is editable while the earlier receipt is still saving.
The write counter, not the screenshot, tests whether the second save ran.

## A failure outside the targeted set

The first complete desktop run passed **755/757**. The two failures were
historical imports, with and without a workspace snapshot. Both reproduced
in isolation (2/4 passed). The test held the version-list reply open; the
missing busy indicator was not a missed frame. Applying a saved record
temporarily selected nothing, which cleared the pending navigation. The
original unit fixture counted setter calls without changing the binding.

Using the actual synchronous setters reproduced an early unlock for both
a saved record and a specific version. A third test observed the old
project with no record before the imported project's mapped historical
version. Independent file import still detaches. Opening saved contents
now leaves the selection to the owning operation and version history to
the scoped refresh. The two existing source claims retain their grades.

All 229 related unit checks passed. The four original browser cases passed
without changing their timeouts or assertions: a save during the held refresh
is rejected, there is no write, and a later save appends exactly once to the
current version. These are local tests with a controlled project library.

The complete desktop rerun passed **757/757**, with zero failed, skipped,
cancelled or pending. Both runs used the same 52 files, concurrency 2, the
same three shells and the same 25 acceptance labels. The action sweep
listed 43 Hub, 54 Installer and 7 Workbench actions. Eight Installer actions
were blocked by their preconditions, not executed. No action was missing or
reported failed. A preliminary attempt without loopback permission could not
start the fixtures; its sandbox errors are not product measurements.

The separate Workbench qualification ran 57 tests twice across the control,
layout and workflow suites, including five rejection boundaries. Both rounds
passed before the saved-record correction. Neither gate installs a product.
Do not add their counts to the document checks as unique tests.

From a development checkout with the browser dependencies available, use
`./scripts/kyuubiki check-desktop-ui-validation` and
`./scripts/kyuubiki check-workbench-validation-qualification`. The
[project selection checks](../tests/integration/README.md) reproduce the
held read on its own.

## Missing proof: a changed decision, not just a new window

`workbench-installed-change-and-redelegate` is a separate test of the
installed user journey. Return to one delegated task and identify which
version was accepted. Change one condition, keep the earlier record,
distinguish unaffected work from work needing review, and let the assistant
finish the remainder within an effective grant and budget. An old reply
cannot replace the revision. Reopen both records and independently compare
attempts with accepted receipts. A manual pause, expired grant or unresolved
write does not grant permission to proceed. An unchanged cold restart,
a successful manual edit or a downloaded file alone cannot satisfy this test.

**2026-12-30, development evidence only.** In the
[isolated limit review](../docs/tutorial-first-research.html#optical-limit-review),
the two local Rust Agents ran three trials before a restart and three after it.
At 0.44 mm, the comparison retained trials 1 and 4, not the original selection
of 6. Trial 2 changed classification at 0.44377574 mm without a new job.
The replacement planner's first choice of 6 was rejected. The selected trial
4 used 6601.56 mm³ vs 6921.56 mm³ for trial 1. The two visits used 4 and 6
fixture requests. This was not a paid model run.

During a control run, the planner picked the eligible second row after just
three trials despite an explicit six-trial minimum. The initial implementation
saved that conclusion. On retest the planner received `incomplete_trials:3:6`
before any continuation write, then completed exactly six distinct jobs.
Discarding a preview also preserved the original choice of 6. The minimum
counts verified trials; it does not validate arbitrary descriptions of which
designs to compare.

A separate three-trial request needed no new solve after a change to 0.47 mm.
An older plan did not move the selection away from trial 3. Changing an input
during a pending append instead caused a conflict, not a completion. Both
successful reports reopened offline with the same job records. See the
[probe names and boundaries](../docs/app-runtime-boundaries.md).
The tests used browser hosts and fixture IPC, not installed applications.
The installed coordinate remains open.

**An eligible answer is not necessarily the requested one.** In the
`limit-volume` control the planner first picked trial 1. It passed both
physical limits but used more material than 4. Hub rejected it with
`volume_not_minimum:1:4` before moving the selection or appending a
decision. A correction selected 4 with six distinct jobs, not seven.
The comparison uses unrounded member volume for comparable, verified
trials only. It does not establish a global optimum or minimize mass.

The same six readings under both limits (display values rounded, stress
limit unchanged at 50 MPa):

| Trial | Peak displacement (mm) | Peak stress (MPa) | Volume (mm³) | 0.45 mm | 0.44 mm |
| ---: | ---: | ---: | ---: | :---: | :---: |
| 1 | 0.416849 | 23.504582 | 6921.5588 | pass | pass |
| 2 | 0.443776 | 26.116202 | 6549.4029 | pass | fail |
| 3 | 0.463165 | 26.116202 | 6229.4029 | fail | fail |
| 4 | 0.436325 | 23.504582 | 6601.5588 | pass | **selected** |
| 5 | 0.449912 | 26.295918 | 6541.3894 | pass | fail |
| 6 | 0.449998 | 26.298409 | 6541.2799 | **selected** | fail |

Trial 4 saved 320 mm³ relative to 1 at the cost of 0.019477 mm more
displacement. Changing the limit did not change the load or justify
repeating a solve. The three saved trials alone were not enough to find 4.

### December 30: distinguish the design from its thermal loads

A temperature change on the same bar used to create a second design.
A passing first row could therefore hide a later overload, or a two-case
request could report only one case. The comparison now keeps supports and
section properties in the design. Prescribed temperatures, temperature
changes and section gradients distinguish loads; an unused value at a
free temperature degree of freedom does not.

In the isolated [thermal-load-cases run](../tests/integration/hub-harness-live.mjs)
the 0.5 m bar, 200 N load, material and section stayed fixed. The two
local Agents returned **0.121 mm at 20 K** and **0.241 mm at 40 K**.
Both saved inputs matched their versions. Independent arithmetic gave
0.001 mm mechanical displacement plus 0.006 mm/K of expansion. Both met
0.25 mm. Rechecking the same exported rows at 0.20 mm rejected either
selection with `limit_exceeded:2:max_displacement`, without submitting a
new job. This last check is a report comparison, not a third solve or
an in-app change of the limit.

The first integration assertion expected the second row to fail whenever
multiple fields changed. That expectation belonged to the area-reduction
case alone. The cases now declare different expected outcomes; both are
checked. This used fixture planning and desktop messages, a real local
Lese VM, editor, project store and two local Agent processes. It does not
establish installed, paid-model or cross-machine coverage.

### December 30: who checked the first selection?

**A failed export hid a false positive.** In the isolated
[initial handoff scenario](../tests/integration/hub-harness-live.mjs)
`selection-obsolete-choice`, the declared limit was 0.002 mm. The two local
jobs gave 0.001289 and 0.002577 mm. Hub selected 1. The fixture changed
only the delivered selection to 2. Before the fix, Hub blocked the report,
but Workbench's own first reply was `done`. Checking only for the absence
of an export would have missed that disagreement.

With the new grant, Workbench evaluated its own verified rows. The
`decision` entry in the local receipt recorded `approved: 1`, `delivered: 2`
and replies `selection_unconfirmed`, `failed`. Both jobs remained, no
third solve was issued, and no report was offered. The unmodified
`spatial-earlier` and `coupled-corrected` controls still returned a
verified report. `selection-stale` and `selection-late-edit` rejected
stale observations. `legacy-hub` removed the initial comparison rules;
`journal-offline` simulated an unavailable save journal. Both stopped
before any project write. One fixture planning request had already been made.

These are Chromium observations with real local services and Lese 0.5.2,
not a pair of installed apps from different releases. New Hub against an
older editor was checked separately at the handshake in a unit test.
A resumed study takes its rules from the verified project and confirmed
amendment, not the incoming grant. The check cannot establish that the
planner interpreted every sentence correctly.

### December 30: is the comparison still the one that was checked?

**Two false successes reproduced.** Changing one member force in a
non-selected result, without changing its job ID, model head or headline
metrics, still produced `Saved results matched: 2`. Changing the readback
while the selection acknowledgement was in flight also passed. These were
changes to a delivered response, not edits to a user's saved project.

In the [live comparison probes](../tests/integration/hub-harness-live.mjs),
`selection-other`, `selection-peer` and `selection-late-result` now stop
with the disputed trial identified, two completed jobs and no export.
Workbench compares **all** recorded job bodies and their identities before
selection and rechecks the comparison after the Lese acknowledgement.
A discrepancy in a peer is not grounds to erase a different displayed
result. This is a check at specific points, not a lock on external writers.

In the [cold resume probe](../tests/integration/hub-harness-cold-resume.mjs)
(`KYUUBIKI_COLD_PROBE=limit-volume`), a mismatched project-bundle result
for trial 1 stopped the new visit before any planner calls or writes.
Both windows identified trial 1; the diagnostic did not admit the history.
With an intact bundle, three existing and three new jobs produced six
distinct records. Tightening the displacement limit from 0.45 to 0.44 mm
left trials 1 and 4 eligible. Trial 4 used 320 mm³ less member volume.
The comparison preview also checks a limit between a measurement and its
rounded display. The report records the criteria and confirmed change,
not a free-form conversation.

A separate `lost-record` run saw four completed trials but only three
acknowledged archive records. The fourth record was on disk. The small
Hub window showed both counts and the uncertain receipt, not permission
to retry. No automatic replay or report followed.

These checks use isolated local services, SQLite, Chromium and Lese 0.5.2.
The planners and desktop IPC are fixtures. This does not close an
installed-app, remote-model or power-loss evidence gap.

### December 30: did revising a limit also change the objective?

It did in a Chinese conditional. Replacing 1 with 0.44 mm in a sentence
starting with “如果” exposed the decimal point as a sentence boundary.
The host turned the last clause into an unconditional minimum-volume goal.
The amendment now compares the whole recognized contract, not just the
changed numeric field.

In `spatial-conditional` and `spatial-volume`, both visits submitted the
same two inputs under a 0.003 mm limit. Four distinct local jobs produced
matching nodal readings and peak displacements (0.001289 and 0.002577 mm).
Before the change, only the conditional visit failed. With the fix, the
fixture could select trial 1 when cost data were absent and the volume
preference was conditional; an explicit minimum-volume request required
trial 2. This is evidence about host enforcement, **not** a cost estimate
or a free-form language understanding test.

The [offline check](../tests/integration/hub-harness-reopen.mjs) also
compared five Rust-rendered exports (six-trial and three-trial resumptions,
earlier spatial choice, thermal load cases and a thermal handoff) with
their observer records. Chromium checked visible fields, narrow layout and
print styles. A separate one-off macOS WKWebView process checked those same
files at 360 and 1160 px, including the selection mark and displayed notes,
against the embedded and submitted reports, without page scripts or extra
resource loads. This did not exercise the installed app's file picker,
physical printing, a phone or the Playwright WebKit build.

Both Chinese and English interfaces produced the same two decisions for
the Chinese briefs. On each of the five exported files the Chromium
receipt's SHA-256 still matched the local HTML, and both WKWebView widths
agreed on the project, job count and selection. In three negative controls
the offline check rejected a changed visible trial number, a changed
conclusion in both visible and embedded content, and an observer record
with a different version. This compares independent views of a run; it
does not authenticate an export's origin.

### December 30: can an unchanged ID hide a different decision?

**Yes, in delivered copies.** In a three-trial isolated project the former
standalone reader accepted four separate substitutions: the saved load,
one member force, the version's owning project and a nodal reading. In a
second run the bundle was intact, but Workbench read a different current
model load (−120.12 rather than −120) under the same version. It attempted
to contact the planner; the test double rejected that attempt. These are
deliberately inconsistent copies, not corrupt rows found in a user's library.

After the fix the [read-only check](../apps/frontend/src/lib/workbench/study-archive.ts)
rejected the four variants and a fifth with an inconsistent study kind.
Permuting the four tables was accepted. Three separate Workbench visits
reported trial 1, without a call, write, or new Agent start. Pasting the
same reference in that Hub session did not open a second approval. With
intact data, three retained plus three new jobs yielded trials 1 and 4
under 0.44 mm; the lower-volume choice was 4.

The conflict also exposed a Hub problem. Returning to the home screen
still offered **Resume study**; disabling the button alone left the reason
hidden behind Advanced. The browser check now covers both collapsed and
expanded states, including pasting the same reference and pressing Enter.
The small-screen reference flow was checked in English and Chinese. The
separate 34-locale layout check covers ordinary controls, not every
translation of this case.

An [observer](../tests/integration/hub-harness-comparison.shared.mjs)
now compares each public receipt, not just job IDs and the selected index.
Two synthetic controls, in English and Chinese, catch trial 4 carrying
trial 3's reading across the limit and a missing or contradictory visible
selection scope. These failures were in the verification path, not in
the solver. Only the local Lese, services, database and Agent executions
were real; the planner and desktop transport were fixtures. No installed
or remote acceptance is implied and no grade was promoted.

In the separate local `hub-harness-live.mjs --all` run, 20 comparisons
completed (40 distinct saved jobs on two same-host Agents). The other
25 cases checked interruptions, user takeover, changed results or
preflight refusals; they are not 25 additional completed comparisons.
All 20 HTML exports reopened offline in Chromium with their original
hashes and `submitted-report` evidence. Those fixtures can check saved
jobs, but not an independently observed final selection.

The local cold-restart suite exercised 30 scenarios. Thirteen completed
and their offline exports matched the independently observed comparison
(`confirmed-project`, 39 retained and 30 new jobs). Seventeen stopped as
expected without a completion report. Detaching the editor during planning
made zero writes; a freshly approved visit continued the same three
trials. Losing the final acknowledgement with six results already on disk
did not authorize a replay or an export. In the insufficient-budget case
the test initially stopped on a stale helper name, not a product failure.
The corrected run checked the disabled action before and after restart:
four calls left, five required, no new request or change to the archive.
These are local browser runs, not proof of a paid model handoff.

### December 30: before a bookmark exists

**Interrupted, not qualified.** An isolated macOS candidate built from the
3.10.6.b development tree (base `502e07af`) started with zero jobs. Hub used
its saved OpenAI Chat Completions connection and `gpt-6.1-sol`, with Lese
authoring and a pause after trial 3. Hub showed four attempts and 42.88 s
of model time. Attempt 4 had no readable HTTP reply. Delivery, total tokens
and cost are unknown. We did not resubmit. There was no model switch, changed
limit, final recommendation or completed HTML report in this paid run.

The two local Agents each completed one job. Across three independent reads
the same two job/version pairs matched the project export; it contained **no
Lese scripts**. The Workbench observer matched node 2, top then isometric
view, and the displayed displacements (0.416849 and 0.443776 mm) to the
correct saved jobs. Both matched the independent two-bar reference. These
are sampled editor observations, not evidence of continuous screen visibility.

**Separate regression.** The old message described delivery but not the
two checked results. Hub now identifies the project and says explicitly
that there is no resume checkpoint. The
[`pre-checkpoint-transport` probe](../docs/app-runtime-boundaries.md)
interrupted a fixture planner at the same boundary, then restarted isolated
services. Two jobs remained; no resume reference, success report or new
Agent start was observed. The separate `limit` control still concluded
with trial 4. Neither test replays the paid request or qualifies the
installed journey. The recalculated totals remain 49/81 coordinates,
63/109 scenarios and 193/220 dimension grades.

**Budget boundary, isolated Chromium.** Two locally rejected proposals
made the first planner spend six calls to get three verified trials.
After restart, `resume-budget` read back all three jobs and versions,
refused to start a five-call minimum with four remaining, and kept the
bookmark. There were zero new requests, writes or Agent starts. Two
independent exports matched except for their export times. By contrast,
`limit` completed with 4 + 6 calls, three reused and three new results;
only trials 1 and 4 passed 0.44 mm. Under the original 0.45 mm limit,
`exact-budget` completed at 5 + 5 calls and selected trial 6. In the
matching `repair-budget` case, an invalid first proposal on the second
visit left only three calls for four required actions. It stopped at 5 + 2
calls with no second-visit writes or new Agent starts. These probes used
fixture planners and desktop IPC with real local Lese, services and
Agents. Playwright WebKit was not installed for the pre-checkpoint check.

At the other boundary, `finish-budget` used eight calls before saving
and exactly two after restarting. The revised three-trial brief selected
3 at 0.47 mm without a fourth job. The resume control stays available
when there are enough calls for a decision, not necessarily another solve.

**Stop is not an undo.** In `claimed-take`, `claim-stop` and `claim-stopped`,
a verified project claim retired the old shortcut even when the user
took over or stopped immediately around receipt delivery. No additional
trial was needed. In `lost-claim`, a missing acknowledgement was not proof
of consumption. Reopening a stale reference must not dispatch another job.

**2026-12-30 · Lese 0.5.2, local development build.** In a fresh
`pre-checkpoint-transport` run, Workbench started on a different blank project.
A manual handoff selected the original project, without opening a result,
adding model calls or writing to the project. The two job IDs in
[Hub](../docs/assets/screenshots/hub-verified-project.png) matched the
[Workbench list](../docs/assets/screenshots/workbench-verified-history.png)
in reverse order and the stored jobs after a service restart. Explicitly
opening the latest result, then returning to Results and opening the other
by ID, matched each job to its own version and displacement. The first
member displayed `2.021e+7` Pa in both; the second displayed `-2.612e+7`
then `-2.350e+7` Pa. Checking the first cell alone would miss a stale table.
The [manual review probe](../tests/integration/hub-harness-project-review.shared.mjs)
compares every row to its own exported values. The planner and desktop
handoff were fixtures. This is not a successful retry of the paid request,
an installed-app acceptance or a change in tensor grades.

The [pinned host](../config/leselang-test-lock.json) was built from clean
commit `a39eaab423245a55cec7c47c9a933754d54819f8`. On the same arm64 Mac:

- The [cold-resume probe](../tests/integration/hub-harness-cold-resume.mjs)
  verified six distinct jobs in each completed case: default (4 + 5 fixture
  calls, trial 6), `limit` (4 + 6, trial 4) and `exact-budget` (5 + 5, trial 6).
  `resume-budget` and `repair-budget` retained three jobs without a second-visit
  write. Both `syntax` and `transport` retained five distinct jobs without
  replay or a final report. These counts exclude the paid run above.
- With [isolated live services](../docs/tutorial-pwdt-automation.html#leselang-compatibility),
  the three Workbench readback tests passed. The migration gate read 24 jobs in
  four parts; a separate stop before a late completion caused no paired write or
  release. The run-panel test counted 9 and 8 executions on two local Agents.
  The five-grid report was read back in two parts. This is not a multi-host run.
- A [synthetic v1 file](../tests/integration/hub-harness-author-vm.test.mjs)
  retaining its original 0.5.0 header matched its receipt in the new VM.
  Changing only the job or only the version produced a mismatch. No user
  project was opened or upgraded.

### December 30: six finished jobs are not a finished decision

The [installed final-only visit](installed-optical-cold-resume-3106.md#decision-only-recovery)
recovered the original six results after an unconfirmed planner response.
One separately approved model request selected trial 6. The six job IDs,
versions and results were unchanged, and neither Agent started a job.
Both native exports matched the independent project readback. The local
reader rejected the consumed reference for both kinds of continuation.
The eleven previous attempts include six with no archived call details;
the project budget is not a provider billing statement.

This adds evidence to `hub-lese-cold-model-resume`, **not a passing claim**.
Rejecting a consumed revision in a read-only client is not the installed
stale-model test. Lost reservation and conclusion replies are covered in
[isolated editor tests](../apps/frontend/test/workflow/workbench-study-finish-only.test.ts),
not by that successful installed write. The original failure remains recorded.

## Follow-up: ordinary documents and visible focus

The latest user choice matters even when the final text is identical to the
starting text. An earlier file picker, preview or clipboard reply must not
replace a later choice. After a simulated reorder of two same-path Hub
favorites, a second Enter must not unpin the other entry. A visible focus ring and
the result of the next key are both part of the check.

- Of 9,760 synthetic history combinations checked directly against the merge
  function, 780 initially failed the repeated-import check. After correction,
  both the second and third imports left the list unchanged and counted no
  additions. Separate browser tests cover ordered edits, not simultaneous writes.
- A temporary adapter exercised the Hub target and receipt logic against
  the cached native project file library. Six names previously created a
  different filename than previewed, and one empty stem reached the host.
  After correction, 17 blank files reopened and validated, the second
  creation left each file byte-identical, and six invalid inputs were
  rejected before writing. Four form cases also checked the history after
  a page reload. Another seven cases checked look-alike letters: four titles
  containing U+212A were shortened before the correction, none afterwards.
  The adapter is not the installed desktop host.
- For 34 languages, seven known history actions per language now match the
  corresponding Hub buttons. The check preserved a custom label, a note, an
  unknown action and the original stored records. In four separate file cases
  an intentional duplicate creation was refused. After reload, pressing Enter
  on the failed entry restored the path without another write. This checks
  consistency of the labels, not the translation quality of each language.
- Escape followed by Shift+Tab previously removed four leading spaces.
  Chromium checked focus in both directions and the unchanged text.
  Offscreen WebKit checked whether key events were consumed; it did not
  demonstrate physical keyboard or native file-panel behavior.
- Installer now distinguishes an empty record, a failed read and a
  confirmed action awaiting readback. In the [desktop fixture](../tests/integration/desktop-deployment-update-closure.test.mjs),
  retrying two outstanding reads did not repeat the write. At seven window
  sizes in four interface languages, 112 click and keyboard observations
  kept the current control and the receipt in view. These are synthetic
  replies, not an installation, a rollback or an installed-host result.

See the [document and selection checks](../tests/integration/README.md),
[Hub name tests](../apps/hub-gui/test/hub-bundle-creation.test.mjs) and
[editor checks](../tests/integration/workbench-ui-checkpoint-documents.test.mjs).
These results do not promote the installed scenario or change its target.

The final isolated run passed 798/798 desktop tests (52 files, 25 report
assertions), up from 795 tests after adding three Installer cases. A run
at 797/798 exposed a dynamic label selector mistaken for an action. The
buttons now use the existing static copy binding; the route check is unchanged.
In the action sweep 96/104 completed and eight Installer actions were
disabled by prerequisites. Separate fixtures exercised those paths.
In 36 Hub focus cases and 32 delayed Installer replies, obsolete results
did not reclaim focus or repeat a write. These are simulated host replies,
not a native file chooser or a live installation.
