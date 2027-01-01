# Changelog

## daji 3.10.6.c

- [Finish a study without repeating the solves](docs/tutorial-first-research.html#optical-final-choice). When all six results are verified but the final choice is missing, approve one model request. Hub counts earlier attempts across visits, including calls without a usage receipt. [The installed candidate reused all six jobs](reports/installed-optical-cold-resume-3106.md#decision-only-recovery).
- [Review a changed limit in Workbench](docs/tutorial-first-research.html#optical-limit-review) before resuming. The report distinguishes a new assessment from a new solve. Changing the actual load still requires a separate calculation.
- [Keep a study's history separate from its controls](reports/study-session-decoupling-20261229.md). Workbench and the Rust SDK validate the saved history before continuing. Orchestra ignores delayed runner notifications from an earlier lease.
- [Check operator identities from compilation through dispatch](reports/study-session-decoupling-20261229.md#operator-descriptions-compilation-and-dispatch-30-december). The three desktop hosts and optional Rust SDK adapter now use [Lese 0.5.2](config/leselang-test-lock.json).
- This [source revision](docs/version-line.md#source-revisions) keeps package versions at 3.10.6. It does not replace an installation or change the research library format.

## daji 3.10.6.b

- [Continue one workflow in Workbench, the Rust SDK and Workbench again](docs/tutorial-headless-rust.html#study-session). The original service keeps the job and its checkpoints. If a receipt is stale or missing, [check the same job](docs/tutorial-recovery.html#unknown-segment) instead of submitting another one.
- Hub preserves the latest file choice and keyboard focus when an older picker returns. New projects show the filename that will be written, and importing the same history again no longer adds duplicate entries.
- Workbench keeps unsaved text when a file picker is cancelled. Escape followed by Shift+Tab leaves the editor without changing indentation. A late preview cannot replace a newer document.
- Installer distinguishes missing records from failed reads. Retrying a read does not repeat an update, and a different channel's success cannot clear the original warning.
- [Desktop checks and limits](reports/tensor-recalibration-20261229.md#follow-up-ordinary-documents-and-visible-focus). This [source revision](docs/version-line.md#source-revisions) keeps the 3.10.6 package, runtime and installed-build records unchanged.

## daji 3.10.6.a

- [Resume a study from its project](reports/installed-optical-cold-resume-3106.md). Hub and Workbench reconcile saved Lese steps with the original inputs and receipts before a new model continues. An uncertain write is not permission to repeat it.
- [Check a pending save](docs/tutorial-recovery.html) after going offline or reopening Workbench. A receipt for another version cannot confirm the selected draft.
- Keep the selected Agent when the list reorders. Close its details when the target disappears or becomes ambiguous, instead of selecting a different Agent. The desktop shells share status wording, visual states and compact controls.
- [Review the solver and SDK checks](reports/solver-taskir-completion-20261228.md) for beam, nonlinear spring and modal chains. Rust, Python and Elixir clients distinguish partial solver work from a completed task.
- This is a [source revision](docs/version-line.md#source-revisions) of 3.10.6. Package versions, update channels and existing installation receipts have not been renumbered.

## daji 3.10.6

- [Edit a signed load after takeover](reports/installed-optical-3106.md#retest-after-the-signed-entry-repair). A partial minus no longer writes zero, abandoning it keeps the previous result, and Escape returns focus to Save after a version is recorded.
- [Follow the six optical support cases](docs/tutorial-first-research.html#optical-support) in Workbench and check the saved study after a manual handoff. A result belongs to its submitted inputs, not the most recently edited model.
- Export project history from all pages and keep numeric columns for all 23 supported study kinds in CSV. Direct execution receipts remain bound to their Agent store.
- [Check an installed model-authored study](reports/installed-optical-3106.md). Hub explains invalid trailing Lese output without rewriting the model's program. Desktop shells publish a startup receipt only after the complete record has been written and synced.
- [Verify both execution routes](CONTRIBUTING.md#changing-a-study). A durable axial-bar run no longer converts Young's modulus twice. The three headless SDKs now check their shared FEM bindings against [one catalog](sdks/fem-solvers.json).

## daji 3.10.5

- [Describe a study in Hub](docs/tutorial-first-research.html#study-request). Review the selected connection, tools and limits before approving. Harness can revise a model after a solve; Workbench reads back the submitted inputs and results. [See the six-trial optical support](docs/tutorial-first-research.html#optical-support).
- [Run a shared workflow](docs/tutorial-composite-workflow.html#workflow-run-panel) without editing its graph. Four importable packages cover stepped loads, parallel bars, adjacent 3D face loads and steady heat conduction.
- [Design a result panel](docs/tutorial-composite-workflow.html#workflow-result-panel) with quantities, units, curves, comparisons and a 3D field. Reopen confirmed output to change its presentation without another solve.
- [Review a Lese parameter edit](docs/tutorial-composite-workflow.html#lese-parameters) before applying it to the active copy. A preview does not change the shared definition.
- [Hand off between two configured models](docs/tutorial-pwdt-automation.html#hub-lese-mission) at an accepted step, within the original call and time limits. Installer checks the Agent pool in its own window. Human takeover blocks remaining automation, not a solve already in flight.

## daji 3.10.4

- [Start a Lese study in Hub](docs/tutorial-pwdt-automation.html#hub-lese-mission). Choose a model provider from presets or a custom endpoint. Installer checks that the available Agents match the approved pool before Workbench starts a study.
- [Recover a save after an interruption](docs/tutorial-pwdt-automation.html#checkpoint-retries). Check the original receipt before opening or clearing it. An older window cannot use that confirmation to open a replacement with the same name and contents.
- Take back control in Workbench without letting a late save overwrite manual edits. Inspect the saved version and the current draft separately. A missing reply is not permission to repeat a solve.
- [Review the proposed SQLite copy](docs/data-lifecycle.html#managed-sqlite-review) before switching runtime versions. Keep the old library for rollback and verify the replacement offline.
- [Inspect automation coverage](reports/coverage-p0-3103-20261223.md) by owner and by acceptance scenario. The Mac and Ubuntu trials used pre-bump candidates, not a public release or a cloud-provider certification.
- [Million-node diagnostics](releases/usability-evidence/3.10.4/benchmark-1m-diagnostic.json): 35 of 40 cases completed. A cantilever timed out, three cases failed numerical checks and the thermal cantilever was not run. Full-scale qualification remains open.

## daji 3.10.3

- [Let a model write Lese from a blank project](docs/tutorial-pwdt-automation.html#hub-lese-mission). Choose a cantilever, instrument support, field transfer or 3D stand in Hub. Review the solve allowance and optionally keep accepted scripts in the project.
- Inspect the saved case that governed a passing design, even if it was not the last solve. Check reversed side loads before accepting a support based on four load combinations.
- [Preview and reopen load cases](docs/tutorial-pwdt-automation.html#load-case-batches) in Workbench. Reading, applying and restoring a case require separate grants. Manual edits invalidate a pending restore even when the user returns to the same values.
- [Use Lese 0.5.1](docs/tutorial-pwdt-automation.html#leselang-compatibility) for scoped navigation and readback in Hub and Installer. Opening a page does not authorize a service change. Installer reports the inspected version rather than its own application version.
- Use each member's resolved material stiffness in the submitted model and its saved input checks. Keep the selected project's scripts and results separate when opening a new study.

## daji 3.10.2

- [Start a truss study from a blank project](docs/tutorial-pwdt-automation.html#blank-project-truss). Follow the model's proposals in Workbench, compare multiple loads, take over manually and reopen the report without contacting the model.
- [Keep Lese scripts with the project](docs/tutorial-pwdt-automation.html#project-scripts). Share one source file between saved models, preserve bindings across rename and export, and inspect the inventory through PWDT or the native project CLI.
- Store model API credentials separately in the desktop credential store, scoped to the exact provider endpoint and protocol. Session-only access remains available.
- [Upgrade a copy of an existing library](docs/data-lifecycle.html#sqlite-maintenance) to database revision 4 before activating this runtime. Opening an old database does not upgrade it.
- Prevent edits against the previous saved model during a pending selection, without blocking manual edits to the local draft.

## daji 3.10.1

- [Run a bounded study from Hub](docs/tutorial-pwdt-automation.html#automatic-study). Review permissions and limits, compare the returned sections, read back the saved worst-case job, and export the study or nominal model. Provider, transport and invalid proposal errors have separate guidance.
- [Start a first study](docs/tutorial-first-research.html#local-first-study) with a readiness check for the local solver identity, not just a process count.
- [Hand off a cantilever after closing Workbench](docs/tutorial-pwdt-automation.html#beam-lese-authoring) in the opt-in Lese rehearsal. Verify the original result before editing, reject spent checkpoints and distinguish a completed solve from a design that meets its limits.

## daji 3.10.0

- [Run a model-guided cantilever trial](docs/tutorial-pwdt-automation.html#beam-pilot). Workbench validates proposed dimensions before dispatch and shows the completed jobs, design margins and stop/resume state. [See the 32-section comparison](docs/assets/beam-design-window.svg).
- [Verify Lese 0.5.0 across Hub, Workbench and Installer](docs/tutorial-pwdt-automation.html#leselang-compatibility) with one pinned checkout. `make test-integration-leselang-live` also checks workflow upgrades and multipart solid reports on real local Agents. The optional automation host is not bundled with the apps.
- Inspect reclaimable build caches with `make disk-usage`. Cache maintenance now runs independently of the full development runner.
- [Compare load cases in Workbench](docs/tutorial-first-research.html#beam-design-sweep) without replacing the working loads. Taking back the editor protects manual changes, and a solve is bound to its submitted input.
- [Program a robust study](docs/tutorial-headless-rust.html#robust-workflow) with explicit designs, loads, uncertainties, solver stages, limits and an objective. Check the solve budget before dispatch and rescore compatible constraints offline.
- [Cross-check a stepped cantilever](docs/tutorial-headless-rust.html#coupled-step) using an independent 3D mesh study. A passing beam estimate is not a manufacturing qualification.
- Open Installer without waiting for every diagnostic and integrity report. Request details from the corresponding panel.

## daji 3.9.9

- [Inspect runtime status in Hub](docs/language-packs.md#projects-subgraphs-and-runtime-controls) across 34 languages. Changing the display language keeps the selected Agent, filters and original diagnostic text.
- Distinguish local services from registered remote Agents. Missing or contradictory counts no longer imply zero Agents or a healthy installation.
- Keep a failed log read visible, even when a manual refresh joins background polling. Late replies cannot replace the newly selected log.

## daji 3.9.8

- Switch languages while [reviewing a subgraph migration](docs/tutorial-composite-workflow.html#portable-gate) without losing draft tolerances or changing workflow identifiers.
- Search the Hub project library by localized family or original ID. If a refresh fails, keep valid local projects available and report a load failure to automation rather than a false “not found”.
- [Check UI translations](docs/language-packs.md#ui-module-contract) across 34 locales. The report separates inherited strings from explicit translations and checks placeholders and packaged copies.

## daji 3.9.7

- [Build reusable subgraphs](docs/tutorial-composite-workflow.html#subgraphs) with named ports and parameters. Nest them, copy them independently or pin a shared revision.
- [Review upgrades](docs/tutorial-composite-workflow.html#subgraph-migration) on the canvas, map changed ports and parameters, then compare the original and proposed workflows before applying the batch.
- [Share regression rules](docs/tutorial-composite-workflow.html#portable-gate) across Workbench, Leselang, the Rust SDK and CI. Require matching branch decisions and numerical tolerances for each case. A failed baseline blocks the upgrade.
- Run independent solves in parallel on Agents, map batches of cases and assemble bounded feedback rounds with the Rust SDK.

## daji 3.9.6

- [Plan the next cantilever measurement](docs/lab-first-pilot.html#sequence) using the readings already recorded, instrument precision and remaining budget. Reopen a saved study and check the baseline before continuing.
- [Compare measurements across fixture changes](docs/lab-first-pilot.html#sequence-batches) without discarding valid earlier data. Screen follow-up loads, spans and probe locations against explicit uncertainty bounds. The worked examples use simulated data.
- [Declare physical inputs](docs/tutorial-operator-sdk.html#physical-resources) in operator manifests and workflow nodes. The Rust headless SDK reports quantities and provenance; the optional example applies a laboratory's local prices.
- Extend development cache cleanup to hashed Cargo example artifacts while preserving named tools, release builds and research records.

## daji 3.9.5

- Compare design margins and mass versus displacement, refine promising thicknesses and [screen for manufacturing limits](docs/lab-first-pilot.html#manufacturing) using machine step, process tolerance and measurement error.
- [Plan a three-span experiment](docs/lab-first-pilot.html#plan-joint) in Workbench or the Rust SDK. Choose probe locations and loads before recording measurements. Applying a plan never fills or replaces readings.
- [Distinguish beam stiffness from fixture motion](docs/lab-first-pilot.html#joint) using two probes and a separate third load. Reopen earlier midpoint records and compare simulated precision budgets without changing the archive.

## daji 3.9.4

- Start a six-case cantilever study from Hub or Workbench. Opening the study does not start a calculation. Compare the local Agent's predictions with analytical results and inspect earlier runs offline.
- [Scan thicknesses and refine the pass/fail boundary](docs/lab-first-pilot.html#sweep) for two materials and three loads. Rank passing designs by their upper mass bound when thickness, stiffness, density or load can vary.
- [Inspect sensitivity](docs/lab-first-pilot.html#sensitivity) for each candidate. Separate one-at-a-time changes from the combined sweep result without submitting more work.
- Use the same study implementation from the Rust SDK. Incomplete or inconsistent sweeps cannot publish a ranking, and reopening an ordinary sweep clears earlier variation settings.

## daji 3.9.3

- Reopen recent projects from Hub and use Installer's overview and guided setup. See the [illustrated walkthrough](docs/tutorial-first-research.html).
- Export a read-only Workbench review directly from the Rust SDK cantilever example. [Compare six predictions](docs/lab-first-pilot.html#sdk-review) with analytical values and inspect the original jobs without running them again.
- Keep the two thicknesses visible in narrow project docks. Incomplete or inconsistent records no longer lead to a design comparison, and importing results alone no longer creates an empty project.

- Save named node and member selections, edit multiple objects in the inspector, and reuse section profiles.
- Compare saved load cases on 2D and 3D trusses and 2D frames. Switch deformation and member stress directly in the viewport at a common scale, without resubmitting jobs or changing the working loads. See the [illustrated example](docs/tutorial-first-research.html#load-cases).
- Compare two cases in linked views or map the signed stress change and displacement vector difference (B minus A). The viewport and PWDT identify the largest change.
- Preserve a frame member's own elastic modulus when it has no explicit library binding. Previously, opening the model could substitute the first material's modulus.
- Write compact project archives, remove redundant desktop icon copies and improve development disk-usage estimates.

## daji 3.9.2

- Use the shared command palette and display preferences in Hub, Installer and Workbench. Context menus keep secondary actions near the current task.
- Search nodes and elements by ID or index, select a range in the current display order and frame it from Properties. The [illustrated walkthrough](docs/tutorial-first-research.html) shows the interaction on a six-bay truss.
- Preview the actual axial mesh before solving, without showing a different study's nodes or a simulated displacement. Large 3D selections keep the viewport's rendering limits.
- Align package manifests, SDKs, language packs and the update catalog on 3.9.2. This [source snapshot](releases/snapshots/3.9.2.json) does not replace previous installation evidence.

## daji 3.9.1

- Group, split and resize Workbench panels without clearing edits. The [illustrated walkthrough](docs/tutorial-first-research.html) shows the four task layouts and how to check loads and supports before solving.
- Switch between recent projects and library tasks in Hub. Review the model-assisted handoff before continuing in Installer or Workbench.
- Align the three desktop shells, runtime, SDKs, language packs and repository update catalog on 3.9.1. The [source snapshot](releases/snapshots/3.9.1.json) does not replace earlier installer checksums or installation records.

## daji 3.9.0

- Resume the original project from Hub after an Installer services check. A changed bundle ID is rejected before launching Workbench; a missing catalog ID leaves the continuation available for a manual retry.
- Align the desktop, runtime, SDKs, bundled language packs and repository update channel on 3.9.0. The [snapshot](releases/snapshots/3.9.0.json) separates source validation from the earlier installed 3.8.8 evidence.

## daji 3.8.8

- Review the active model and execution mode next to Run Study. Small 1D beams show signed nodal forces, moments and distributed loads.
- Distinguish pending submission, accepted jobs and worker assignment. Progress or failure data does not unlock the result, and overlapping GUI and PWDT submissions share a guard.
- Export a project and reopen its archived results read-only from Project Exchange. See the [first research tutorial](docs/tutorial-first-research.html).
- The sealed lab RC1 and its qualification records are unchanged.

## daji 3.8.5

Align desktop, runtime, SDK, language-pack and book versions. Workbench can
retain solid face loads and project supports, show or suppress intermediate
modeling frames, and export the same three refinement jobs for a headless SDK.
This source baseline does not publish binaries or replace the sealed 3.8.4
lab candidate. See the [version ledger](docs/current-line.md#version-and-evidence-ledger).

## daji 3.8.4 (development)

November 27, 2026. Workbench development and the fixed macOS lab RC1 share
the version number, not the same contents. The stable packages and last
recorded three-shell installation remain at 3.7.8.

- The [RC1 operator card](docs/lab-workbench-rc1-card.html) identifies build
  3080401 for the offline six-case cantilever export and reopen exercise.
- Later source work adds [editor mesh convergence](docs/lab-first-pilot.html#edited-panel)
  through PWDT and Leselang. The nonuniform panel kept its right-edge resultant
  at −1 N on three grids; displacement did not meet the 2% stability criterion.

## daji 3.7.1

October 24, 2026. Local desktop refresh and version reconciliation.

- Align first-party packages, lockfiles, runtime manifests, language-pack targets,
  brand mirrors and current documentation with the existing 3.7.1 Git checkpoint.
- Keep desktop runtime cards content-sized, place selected details on a separate
  row, and stop informational side panels from stretching short cards vertically.
- Preserve compact responsive layouts and correct semantic console headings
  across Hub, Installer and Workbench.
- Include the retained harmonic Schur-update, factor-compensation, row-quotient
  and RHS-promotion hardening without relabeling earlier numerical evidence.
- Refresh the macOS native runtime, static frontend and three separate desktop
  applications. Local installation and acceptance are recorded in the snapshot.

See `docs/current-line.md#daji-371-local-packaging` and
`releases/snapshots/3.7.1.json` for working-tree provenance and exact scope.
This is not SDK registry publication, public distribution, notarization or
new cross-platform/physical-solver qualification.

## daji 3.7.0

October 23, 2026. Original-equation admission and numerical-range hardening.

- Recheck complete assembled equations before constraint elimination in the
  selected scalar, mechanical, projected thermal-frame, Newmark, Newton and
  harmonic paths. Fixed values must match exactly; support reactions remain
  valid outputs rather than being incorrectly forced to zero.
- Recover representable frequency products, complex elimination updates and
  complete-row back substitution without overflowing temporary expressions or
  silently erasing tiny contributions. Reject genuinely unrepresentable outputs.
- Check displacement, extension and force publication separately, with bounded
  cancellation, explicit failure and clean same-input replay regressions.
- Clarify Solver/Engine/Agent ownership and disposable build-storage rules;
  preserve regression sources and historical evidence instead of generated bulk.
- Align first-party packages, lockfiles, language-pack targets, release contracts,
  the active tensor profile and current Markdown/HTML documentation to 3.7.0.

See `docs/current-line.md#daji-370-checkpoint` and
`releases/snapshots/3.7.0.json` for exact checks and retained report provenance.
Earlier macOS/Linux source runs are not relabeled as installed acceptance.
No desktop rebuild, installation, registry publication or public distribution
is included; the installed baseline remains 3.4.0 and qualification stays blocked.

## daji 3.6.0

October 12, 2026. Workflow recovery and evidence-admission checkpoint.

- Retain dispatch/cancellation ownership checks and bounded, identity-bound
  receipt/output/branch recovery without replaying ambiguous work.
- Harden result collection, scoring, quality composition and next-round
  admission against incomplete, malformed and contradictory evidence.
- Align Rust and Elixir ranking-order, ordinal and nested-score checks, with
  shared fixtures and explicit corrected fresh-run regression coverage.
- Align first-party source packages, language-pack targets, release contracts
  and documentation to 3.6.0 without changing protocol identifiers or history.

See `docs/current-line.md#daji-360-checkpoint` and
`releases/snapshots/3.6.0.json` for evidence and limits. Historical tests are not
relabeled as fresh release qualification. No desktop rebuild, installation,
publication or new physical/remote/scale qualification is included; the last
recorded local installed baseline remains 3.4.0 and tensor gaps remain open.

## daji 3.4.7

October 5, 2026. Bounded modal research and verified repository cleanup.

- Add test-only material, request-reassembly, ordering, physical-readback and
  bounded lattice comparisons with explicit cumulative budgets and failure
  replay. Keep production Solver selection and Engine/Agent ownership unchanged.
- Preserve 39-of-42 candidate readbacks and record the three unresolved
  128-member inputs without claiming production or platform qualification.
- Remove three superseded JavaScript contract checkers, point coverage evidence
  at their Rust owners, and delete 21 duplicate or incomplete historical reports.
- Align first-party packages, lockfiles, language-pack metadata and current
  documentation to 3.4.7. Historical reports retain their original provenance.

See `releases/snapshots/3.4.7.json` and the dated modal reports for exact scopes.
No desktop rebuild, runtime replacement, registry publication, remote platform
test or new large-scale qualification is included. The installed baseline
remains 3.4.0 and release readiness remains separately gated.

## daji 3.4.5

October 4, 2026. Modal cancellation safety and bounded numerical correction.

- Extract physical tridiagonal bands once, validate symmetry and range, and
  propagate cancellation or preparation errors rather than falling back silently.
- Add bounded cooperative checks to modal vector arithmetic, refinement and
  final physical validation without changing ordinary arithmetic order.
- Keep candidate spectra private until the original stiffness/mass and physical
  shape checks complete. Failed or cancelled later modes discard earlier modes.
- Admit complete dense spectra for nontridiagonal single-mode problems up to
  256 active degrees of freedom, using the unchanged 1e-8 physical residual gate.
- Apply bounded, automatically partitioned coordinate correction to unresolved
  single-mode shapes. Keep the eigenvalue and original root neighborhood fixed.
- Extend independent physical reassembly, failure replay, Rust Headless and
  Agent-stage regression coverage while retaining Solver numerical ownership.
- Record multimode, projection, coherent-phase and quantized-QR comparisons as
  test-only candidates, not public runtime fallbacks or installed qualification.
- Align source, SDK, language-pack, installation and current documentation
  metadata to 3.4.5 while preserving protocol identifiers and report provenance.

See `releases/snapshots/3.4.5.json` and the dated modal reports for verification.
The tiny-scale 128-element public solve remains fail-closed; a successful
test-only candidate is not a successful public solve. Recompute affected modal
results before research reuse. No desktop rebuild, package publication, new
remote platform test or large-scale qualification is included. The installed
baseline remains 3.4.0, and tensor readiness gaps remain open.

## daji 3.4.4

October 2, 2026. Modal numerical reliability and bounded Agent execution.

- Check full physical frame assembly before support reduction, and share
  range-aware mass normalization between dense and prepared inverse paths.
- Preserve soft modal components, weak couplings, repeated-root subspaces,
  physical shape normalization, and original stiffness/mass residual gates.
- Improve bounded sparse inverse iteration, prepared factor reuse, chain
  recognition and tridiagonal recovery without relaxing convergence budgets.
- Separate exceptional sparse-product scales into binary mantissas/exponents;
  avoid representable-result loss from intermediate underflow or overflow,
  while ordinary products retain their existing arithmetic order.
- Enable only planar and spatial modal built-ins alongside the bar route in
  Agent TaskIR admission. Validate matching built-in entrypoints and dispatch
  through Engine rather than adding numerical implementations to Agent.
- Preserve numeric JSON round trips and task digests; test live TCP admission,
  cancellation, failure isolation, same-connection recovery and fresh replay.
- Add native development-cache inspection and allowlisted cleanup. Reduce
  development debug data without changing release profiles or installed apps.
- Align product, SDK, language-pack, installation and documentation metadata
  to 3.4.4; keep protocol versions and historical test provenance unchanged.

See `releases/snapshots/3.4.4.json` and the dated modal reports for verification.
Recompute affected historical modal results before research reuse. The retained
128-element bending case still fails closed within its original budget. Local
debug microbenchmarks are not release throughput or whole-solve speedup claims.
This source release does not rebuild desktop apps, publish packages or certify
new platform/scale coverage. The installed baseline remains 3.4.0, and tensor
readiness gaps remain open.

## daji 3.4.3

September 28, 2026. Structural and thermal-structural numerical reliability.

- Harden truss and thermal-truss geometry, temperature averaging, recovered
  fields, displacement norms, and strain energy against range loss.
- Split beam and frame element/system assembly into checked Solver-local
  modules while keeping the Engine and operator interfaces independent.
- Validate assembled and recovered values even for fully restrained systems;
  invalid arithmetic fails instead of becoming a successful null-valued result.
- Recover full planar bending-field energy and avoid subtractive cancellation
  in spatial thermal-frame elastic energy.
- Normalize spatial directions without squared-norm overflow; use a stable
  exact-constraint basis for thermal-frame supports and reaction recovery.
- Reorthogonalize explicit spatial section hints without changing the default
  reference-axis convention; retain rigid modes and equivalent-hint fields.
- Add analytical, orientation, refinement, cancellation, and fresh-replay tests,
  including Rust Headless plan/bridge/Engine execution on macOS and Linux.
- Align package, SDK, language-pack, installation, and documentation metadata
  to 3.4.3 without changing protocol versions or relabeling historical evidence.

See `releases/snapshots/3.4.3.json` for verification and limits. Recompute affected
historical energy, extreme-range, support, or near-parallel section-hint results
before research reuse. This source release does not rebuild desktop applications,
publish registry packages, or certify new physical/scale coverage; the last local
desktop/runtime installation remains 3.4.0 and tensor readiness gaps remain open.

## daji 3.4.2

September 27, 2026. Atomic workflow administration and solver-kernel reliability.

- Admit workflow jobs and initial recovery state atomically; reject duplicate or
  invalid initialization without overwriting existing execution receipts.
- Delete jobs and results together under the Orchestra lease, stop tracked local
  runners only after commit, and reject late publication of deleted work.
- Guard result editing/deletion with one storage mutation: retain workflow
  identity, reject private recovery injection, and never recreate missing results.
- Correct signed CST triangle gradients for clockwise/mixed-orientation meshes,
  including thermal expansion and recovered mechanical fields.
- Stabilize Q4 and tetrahedral geometry under large coordinate translations;
  reuse stiffness intermediates and reject nonfinite element coefficients.
- Harden thermal-plane temperature interpolation, recovered fields, energy totals,
  and displacement norms against representable-range overflow and cancellation.
- Add closed-form, permutation, fault-injection, headless, and Linux regression
  evidence. Kernel benchmark gains are not whole-solve performance claims.
- Make update-catalog self-tests independent of retained local desktop builds,
  with explicit declared/present artifact rendering coverage.
- Align product, SDK, desktop, language-pack, and current documentation metadata
  to 3.4.2; preserve protocol identifiers and original evidence versions.

See `releases/snapshots/3.4.2.json` for verification and scope. Recompute historical
clockwise/mixed-orientation CST results before research reuse. This is a source
release, not a desktop rebuild, binary download, or registry publication; the last
locally built and installed desktop/runtime baseline remains 3.4.0.

## daji 3.4.1

September 27, 2026. Workflow publication and storage recovery hardening.

- Aligned Rust and Elixir workflow conditions and named-input routing through
  shared fixtures, including exact numeric comparisons and branch isolation.
- Made job updates compare the full observed snapshot, preserving concurrent
  metadata and preventing stale watchdog transitions from overwriting new work.
- Publish solver completion and its result atomically. Premature Agent progress
  stays in postprocessing until the final response is validated and committed.
- Commit workflow runtime, recovery envelopes, and job progress together, with
  stale-claim rejection and rollback coverage on SQLite and memory backends.
- Consolidated memory job/result persistence into one integrity-checked snapshot
  generation, with bounded recovery files and one-time legacy import.
- Keep recovery coordination and watchdog scans alive through scoped storage
  outages. Health reports degraded state and unknown counts rather than false
  success; normal programming errors are not swallowed.
- Aligned product, SDK, desktop, language-pack, and current documentation metadata
  to 3.4.1 without changing protocol identifiers or relabeling historical evidence.
- Show an explicit empty state when a source release declares no desktop packages.

See `releases/snapshots/3.4.1.json` for verification and scope. This is a source
release, not a new desktop installation, binary download, or registry publication.
The last locally built and installed desktop/runtime baseline remains 3.4.0.

## daji 3.4.0

September 27, 2026. Workflow reliability and coordinated local packaging.

- Added bounded graph preflight and operator-output publication contracts,
  with shared Rust/Elixir fixtures and API recovery coverage.
- Made diagnostic bundle ordering independent of serde_json feature unification.
- Fixed CI metric-contract scanning after module splitting and updated the
  headless terminal-receipt assertion to the current completion contract.
- Added one bounded retry for the identified Chromium/libdbus pre-page startup
  crash, retaining failure diagnostics without retrying application assertions.
- Isolated live operator-task test databases, retained startup diagnostics, and
  made parallel Agent test directories exclusive even at identical timestamps.
- Cleared native runtime, Agent, and test/example Clippy warnings without lint
  suppression; the four-package strict all-target check passed.
- Aligned desktop shells, native runtime, SDK metadata, language packs, and
  current documentation to 3.4.0; protocol versions remain unchanged.

See `releases/snapshots/3.4.0.json` for actual build and verification outcomes.
Historical evidence is not relabeled, and this is not registry publication,
notarization, or automatic deployment to other machines.

## daji 3.3.0 local packaging follow-up

- Grouped study setup, modeling, inline checkpoint save, execution, and result
  review near the modeling viewport, reusing existing save and PWDT contracts.
- Added duplicate-submit protection across panel switches, live cancellation,
  failed-call recovery, compact-layout, and RTL browser regression coverage.
  Fullscreen uses the existing controls without duplication.
- Aligned desktop/runtime packages, SDK metadata, and local language packs to
  3.3.0. This is a local macOS rebuild, not public or registry publication.

Build and installation outcomes belong to `releases/snapshots/3.3.0.json`.
The preceding documentation-only checkpoint below retains its original scope.

## daji 3.3.0 development checkpoint

September 20, 2026. This entry summarizes recent source changes carried forward
from 3.2.x; it is not a package publication or installed-release qualification.

- Added a focused Hub bundle-creation flow with native directory selection.
- Reorganized PWDT into a dedicated workspace with an embedded editor and
  grouped controls; compacted dense material, runtime, and security panels.
- Corrected mixed-language Workbench root and extended language-pack copy and
  completed the bounded Arabic, Persian, and Spanish PWDT copy contracts.
- Added localization regressions for locale switching, retained drafts and
  execution state, accessible labels, and installed macOS Pyodide controls.
- Aligned the central HTML book, Hub documentation shelf, model onboarding,
  and current architecture metadata to the 3.3.0 development checkpoint.

The packaged baseline remains `3.2.0`. Historical evidence, schema versions,
and open readiness gates are unchanged. Translation is not yet certified for
every surface in all 30 locales. See [current progress](docs/current-line.md)
and [language-pack scope](docs/language-packs.md) for the detailed boundaries.

Older entries below are retained snapshots, not a complete intervening history.
Use Git history and the linked current-line documentation for later development.

## tamamono 1.8.1 workflow reliability snapshot

### Changed

- started formalizing workflow-run lifecycle handling instead of leaving run
  state as ad hoc frontend-only strings
- introduced shared frontend job-status helpers for active, terminal, failed,
  and detached workflow-run states
- workflow runs now retain explicit polling attachment state, so the Workbench
  can show when a run has detached from active polling instead of only dropping
  a transient message
- added structured `status_detail` metadata to job payloads so stalled,
  watchdog-timeout, execution-timeout, and operator-cancelled failures are no
  longer hidden only inside freeform message strings
- carried the new structured job-status detail into:
  - workflow run trace cards
  - workflow history reopen flows
  - headless job fetch / wait flows
  - library and admin job list surfaces

### Notes

- this is a `1.8.1` hardening step inside the current `1.8.x` line, not the
  start of the planned `1.9.x` task-system expansion
- formal release metadata and generated update-catalog artifacts are still on
  the published `1.8.0` snapshot until the repository-wide version contract is
  advanced together

## tamamono 1.8.0 security hardening snapshot

### Changed

- stopped the desktop installer from returning plaintext `.env.local` secrets to
  the Tauri renderer during env reload; sensitive fields now round-trip as
  configured-state plus explicit overwrite intent
- moved workbench operator secrets out of browser-persisted storage and into
  in-memory session state; legacy local/session storage tokens are scrubbed on
  load
- removed the cluster-route fallback from `KYUUBIKI_CLUSTER_API_TOKEN` to
  `KYUUBIKI_API_TOKEN`; remote cluster registration, heartbeat, and removal now
  require the dedicated cluster token
- replaced direct string token equality in the Phoenix security helper with
  constant-time comparison

### Verified

- `mix test test/kyuubiki_web/api/cluster_security_api_test.exs test/kyuubiki_web/api/control_plane_api_test.exs`

## v0.4

Kyuubiki `v0.4` is the release where the system becomes much more explicitly multi-program: browser workbench, desktop shells, orchestrator, direct mesh routes, and headless solver agents can now be reasoned about as cooperating surfaces instead of one blurred stack.

### Added

- shared desktop runtime crate for Tauri installer and Tauri workbench shells
- Tauri desktop workbench shell logs/status workflow
- direct-mesh result chunk API for large result review without Phoenix on the solver hot path
- stable frontend `typecheck` command that prepares missing Next route type artifacts before `tsc`
- integration smoke coverage for:
  - local orchestrator + agent + API solve flow
  - protected cluster register / heartbeat / unregister flow
  - `direct_mesh_gui` LAN discovery + direct solve + chunk retrieval
- aggregate `make test-integration` entrypoint

### Changed

- tightened startup/restart behavior in `scripts/kyuubiki` with explicit port release and listener wait logic
- aligned `direct_mesh_gui` input normalization with the main frontend job contracts
- continued hardening remote cluster security with:
  - dedicated cluster token
  - allowlists
  - fingerprint binding
  - replay-window timestamp checks
- continued documenting the stack as independent but cooperating programs with shared contracts
- clarified multi-platform desktop packaging with staged `macos / linux / windows`
  desktop manifests, Windows `.ico` support, and a formal desktop release checklist

### Direction after v0.4

- extend integration testing into the Tauri workbench shell end-to-end path
- keep pushing visible-window-driven chunking instead of page-style browsing
- deepen distributed and peer-mesh execution without re-coupling the frontend to Phoenix
- keep refining the desktop and direct-mesh surfaces as first-class runtime modes

## v0.3

Kyuubiki `v0.3` is the release where the system starts to behave like an engine-backed FEM workstation under real scale, not just a coherent local-first prototype.

### Added

- formal benchmark scaling tiers for `10k`, `15k`, and `20k`
- checked-in single-machine baselines for `medium`, `10k`, `15k`, and `20k`
- benchmark comparison reports and regression gates
- progressive/lazy rendering for large viewport result windows
- adaptive chunk windows with jump navigation for large result browsing
- watchdog-backed job timeout, stale detection, heartbeat status, and cancel flows
- runtime remote-agent registration and heartbeat APIs for distributed deployments
- explicit control-plane and solver-RPC protocol descriptors
- Rust agent self-description and generic runtime RPC methods (`ping`, `describe_agent`)
- headless agent runtime metadata for standalone, orchestrated, and peer-mesh cluster modes
- gossip-lite peer discovery for LAN solver meshes
- explicit frontend runtime split in the architecture:
  - `orchestrated_gui`
  - `direct_mesh_gui`
- direct-mesh frontend API routes that let the Next.js shell inspect and solve
  against LAN Rust agents without going through Phoenix

### Changed

- pushed sparse-first solver performance further for `2D truss`, `2D plane triangle`, and `3D truss`
- improved single-machine `M2 + 16GB` behavior through `10k` and into the `15k`/`20k` node class
- tightened the frontend toward a denser editor-style layout with more segmented tabs and less card sprawl
- continued separating engine, orchestrator, installer, and workbench responsibilities
- made the GUI, control plane, and solver agents more explicitly deployable as independent programs
- clarified that the future frontend can run either through Phoenix or directly
  against a LAN peer mesh while sharing the same contracts

### Scale snapshot

- `10k` is now the practical comfort tier
- `15k` is a stable upper tier
- `20k` is a real single-machine stretch tier, with model-family-dependent cost

### Direction after v0.3

- push viewport-driven chunk loading beyond page-style result windows
- keep improving sparse solver stability and performance before chasing larger raw node counts
- deepen distributed orchestration and remote deployment workflows without coupling them to any single frontend mode

## v0.2

Kyuubiki `v0.2` is the first release where the system behaves like a coherent local-first FEM workbench rather than a loose prototype.

### Added

- Next.js workbench with:
  - `1D axial bar`
  - `2D truss`
  - `2D plane triangle`
  - `3D space truss`
- immersive `3D` workspace mode
- direct `2D` and `3D` node drag editing
- `3D` box selection, focus, frame selection, link editing, duplication, mirror, and nudge tools
- multi-material model support for `2D truss`, `3D truss`, and `2D plane triangle`
- external material import from `JSON` and `CSV`
- project / model / model-version CRUD
- job / result CRUD
- portable project formats:
  - `.kyuubiki.json`
  - `.kyuubiki`
- chunked result browsing for large result sets
- Rust engine facade crate
- benchmark profiles: `medium`, `large`, `v2`
- Rust installer CLI
- Tauri installer GUI

### Changed

- moved toward engine-first separation between frontend, orchestrator, and solver
- added multi-agent Rust RPC execution with round-robin dispatch and failover
- added dual database support:
  - local-first `SQLite`
  - distributed/cloud `PostgreSQL`
- improved 3D workspace layout so the viewport can fully occupy space when auxiliary docks are closed
- reworked frontend into a denser, more ergonomic workbench with tabbed panels and virtualized lists

### Persistence

- persisted projects
- persisted models
- persisted model versions
- persisted jobs
- persisted results
- database snapshot export

### Tooling

- `make start-local` / `make restart-local`
- `make start-cloud` / `make restart-cloud`
- `make doctor`
- `make validate-env`
- `make export-db`
- `make installer-gui-dev`
- `make installer-gui-build`

### Direction after v0.2

- single-machine `10k`-node workflows on `M2 + 16GB`
- stronger sparse-first solver paths
- more engine-style result chunking and viewport-driven loading
