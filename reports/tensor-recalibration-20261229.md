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
