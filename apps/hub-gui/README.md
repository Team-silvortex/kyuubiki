# Hub GUI

Hub GUI is the desktop operator shell for workload entry, runtime posture, and
project/workflow navigation.

## One request, one review

Start on **Home**. In the default **Harness** mode, describe the goal, known
data, units and stopping condition, then choose **Review plan**. An empty
request focuses the input. Reviewing is local. An active study or pending
receipt takes precedence over a new request. See the
[illustrated walkthrough](../../docs/tutorial-first-research.html#study-request).

[Harness](ui/hub-harness.js) does not match a keyword to a study. It intersects
the checked Agent pool with [typed editor contracts](../desktop-shared/src/harness-tools.ts).
The approved model receives the goal, tool cards, remaining budget and
verified numerical results, not job handles. It can propose a new mesh,
revise a verified trial, choose an earlier result, ask for missing data or
stop as unsupported. The host turns a checked action into a scoped Lese
visit. It does **not** run arbitrary source from the prompt.

In the development tree, **Let the model write Lese scripts** asks for
[bounded drivers and proposals](ui/hub-harness-lese.js) instead of using
only host-generated visits. It does not change the caller's authority.
[Preview](ui/hub-study-view.js) and [plan](ui/hub-study-plan.js) stay
separate from the [controller](ui/hub-research.js): a preview needs
neither model transport nor the credential field. See the
[design and recovery guide](../../docs/hub-architecture.md).

Workbench starts blank. It saves each trial as a separate model in the same
new project, checks the submitted input against the saved version and reads
the completed job before another planning turn. At most six solves and ten
planner calls per approval. A rejected proposal can be corrected once;
a missing write receipt or an unknown model delivery is not a retry signal.
The [offline export](ui/hub-harness-report.js) keeps the numerical ledger,
not the free-form prompt or the model's interpretation.

Use **Advanced → Study type** to explicitly opt into a
[predefined study](src/hub-study-routes.ts) or local preset matching.
[Request matching](src/hub-study-intent.ts) and [form binding](src/hub-study-forms.ts)
apply only to this path. Four presets use model-authored Lese. The
[execution plan](ui/hub-study-plan.js) checks workload and call limits.
A Workbench subgraph is not a new Hub route.
Use the [subgraph inspector](../../docs/tutorial-composite-workflow.html#parameter-controls)
to publish editable fields with a reusable workflow instead.

The Hub owns a local, bounded suggestion, not a general language interpreter.
The input method owns composition. For example, [Suzaku Map](https://github.com/Team-silvortex/Suzaku-map)
on Linux IBus can offer candidate text. Hub does not query its drafts, share
provider settings, run pasted Lese, or grant it control. The review form,
existing approval and independent Workbench readback remain authoritative.

## Model connections

Model control and AI study share one connection editor. Enter a key for this
session, or select **Save on device** for an HTTPS endpoint. Keys are never
imported from a project or an old browser session. **Check saved key** is a
local lookup, not a test of the provider or its billing. Only the desktop Hub
can use the saved binding; a different protocol, path or origin needs its own
binding. Deleting an entry does not revoke the key at the provider.
See [credential storage](../../docs/security.md#credential-storage-stance) and
the [operator tutorial](../../docs/tutorial-pwdt-automation.html).

### One connection, transferable work

Select a **Lese ·** preset under **Home → Advanced → Study type** and choose
**Review plan**. The default is **Primary only**. An optional
partner is a second model ID on the *same* connection. Hub remembers that
preference for the selected protocol, endpoint and primary, not permission to
run a study. A new study still needs approval. Changing the endpoint, protocol
or primary detaches the partner. A provider may charge the two models differently.

The reusable boundary is **host-owned state, replaceable planner**:

1. The host owns the credential binding, approved pair, study scope, remaining
   calls, correction limit and deadline. Neither model can expand those limits.
2. A live reply can prepend `// @next-model partner` or `// @next-model primary`.
   This is Hub routing metadata, not Lese syntax. The host strips it before
   execution. A saved project, cached script or rejected draft cannot switch
   models. A correction stays with its author and replaces the pending request.
3. Only a confirmed step enables the switch on the next fresh card. The new
   author receives that card, relevant verified measurements, accepted stage
   names, job count and remaining calls. No conversation replay, key or new
   window grant is needed. Installer checks solver readiness; Workbench owns
   project state and confirms writes. An unknown result needs reconciliation,
   not a second submission.
4. The Hub `study_progress` observation exposes only role, transfer count and
   remaining calls for a paired run. Local reports trace requested model IDs
   by round, not provider attestations. The native exporter checks the trace
   against accepted programs. Taking over ends automatic control; it does not
   cancel an already submitted job.

The routing state machine is in [hub-lese-planners.ts](src/hub-lese-planners.ts).
This is in-session transfer, not unattended process recovery. No model
configuration is imported from another application's project.

#### Reusing this pattern in another host

Copy the division of responsibility, not the solver or a prompt transcript.
Keep the provider adapter, the planner and the effect owner separate:

| Boundary | What may cross | What must stay local |
| --- | --- | --- |
| Connection to planner | Current role, limits and a stage-specific task card | Stored credential, origin trust, billing and approval |
| Planner to host | One proposed program and an optional next role | Permission to execute, retry, change provider or raise limits |
| Executor to host | A checked observation for the expected step and revision | Write journal, window ownership and reconciliation |
| Host to next planner | Accepted stages, remaining calls and the minimum verified task data | Previous chat, opaque handles and credentials |

For example, a sizing card needs measured displacement and stress with units,
not a project ID or the ability to repeat a solve. Each host needs its own
definition of a confirmed effect. An accepted script alone is not proof of
that effect. If a person takes over, drop late plans; if an effect is
uncertain, reconcile it with its owner before continuing.

Run `node --test apps/hub-gui/test/hub-lese-planners.test.mjs` to check
ownership, budgets and correction behavior without a model API. The schedule
test enumerates primary/partner assignments on the four current sequences;
it does not test a provider's ability to choose a useful assignment.

For an opt-in check, set `KYUUBIKI_LESELANG_ROOT` to the built, pinned Lese
checkout. Use the same editor, native runtime, Rust CLI and test Orchestra
builds as the desktop study trials. From the repository root run:

```sh
node tests/integration/hub-lese-handoff-live.mjs --beam
node tests/integration/hub-lese-stand-live.mjs --fourth --handoff
```

Set `KYUUBIKI_STUDY_FROM_HOME=1` for either command above to drive the Home
input instead of selecting a study and filling the load controls. The beam
must use −5 N (not the −3 N default); the stand must show four cases and 12
jobs before approval. Run `node --test tests/integration/hub-study-intent.test.mjs`
for browser input, draft and review checks without a solver. These exercise
composition events, not a native IBus installation.

Replace `--beam` with `--field`, `--held`, `--rack` or `--full` for the
transfer control and four/eight-load rack trials. The stand also accepts
`--handoff-refused`, `--handoff-invalid` or `--handoff-stop` in place of `--handoff`. These trials
use deterministic model replies and a browser IPC fixture, not real provider
accounts or installed app windows. They run the actual VM and local solvers.
The beam saves a synthetic device binding and reloads Hub before approval.
Set `KYUUBIKI_STUDY_WEBKIT=1` with the matching Playwright WebKit installed
to run both the study and the independent HTML reopen in WebKit. Browser
engine and version must agree. This still does not exercise native windows.
For an independent single-planner control, run the stand with `--fourth`
alone. Compare `check` in the two `independent.json` files, not job IDs.
Open the printed `outputs/hub-lese-*/` directory for the HTML and independent
readback, or `interruption.json` for the three negative controls.

### Film the four-load handoff locally

With the prerequisites above, add FFmpeg with `libx264` on PATH for recording
only. From the repository root:

```sh
KYUUBIKI_STUDY_FILM=1 node tests/integration/hub-lese-stand-live.mjs --fourth --handoff
KYUUBIKI_STUDY_FILM=1 node tests/integration/hub-lese-stand-live.mjs --fourth --handoff-edit
KYUUBIKI_STUDY_FILM=1 node tests/integration/hub-lese-stand-live.mjs --fourth --handoff-stop
```

Each run starts a separate project. The resulting `stand-live.mp4` samples
only the isolated browser pages, with live editorial annotations. `film.json`
lists scene changes, counts and sample timing. Approval, operator actions and
review are test-driven. The planner replies and desktop IPC are simulated;
this is **not** footage of a paid model or an installed desktop session.
Omit the environment variable for the same checks without recording pauses.

In `--handoff-edit`, Workbench takes control while a reply is outstanding.
The operator changes only the apex Z load from -180 N to -240 N before
releasing that reply. The interrupted mission stays at 4/12. `manual.json`
separately verifies the fifth version, one manual job, the four unchanged
records and the displacement, axial stress and strain energy against a
three-degree-of-freedom reference calculation. This extra job is not part of
the autonomous budget or a completed optimization report.

## Bundle Entry

Bundle tools separates creating or opening a file from advanced archive work.
Create opens a name/location dialog with a native folder chooser and destination
preview; Open uses the native `.kyuubiki` file chooser. Existing files are never
overwritten, cancellation keeps the current bundle, and failures retain the draft.
Advanced tools, operation details, and recent history are initially collapsed.

The fixed `project_bundle_pick_path` command only selects paths. File creation
still goes through `guarded_mutation_action`, with directory/name validation in
`kyuubiki-project-bundle`. PWDT keeps its existing raw-path creation route and
does not require a modal or native chooser. No frontend filesystem scope or
Node runtime dependency is added. The UI boot fallback cannot create files.

See the [HTML walkthrough](../../docs/tutorial-first-research.html#hub-bundle-file).
Browser regression coverage is in `tests/integration/hub-bundle-creation.shared.mjs`;
native filesystem cases are in `workers/rust/crates/project-bundle/tests/create.rs`.

## UI Source Layout

The assistant runtime context starts collapsed with a short running/total count.
Expanding it reveals a service list; configuration/paths and raw diagnostics have
their own disclosures. Native structured states drive both the count and guide
recommendations, while raw output remains selectable text. Refresh and language
changes preserve disclosure state. A failed refresh clears stale service states.
The local Agent count, control-plane detail and assistant share the same
snapshot validation. They do not infer local readiness from remote registry
counts. Switching languages preserves a selected Agent by its local or Mesh
identity, rather than its translated label or position in the list.
Run `npm run test:smoke` in this directory for the runtime snapshot and log
tests. The [language pack guide](../../docs/language-packs.md) shows the
corresponding browser fixture and describes its limits.

- `src/`
  TypeScript source for Hub-owned UI contracts as they are migrated.
  Current migrated sources include `hub-app-config.ts`, `hub-state.ts`,
  `hub-lese-choice.ts`, `hub-lese-planners.ts`,
  `hub-storage.ts`, `hub-workload-library.ts`, `hub-action-contexts.ts`, and
  `hub-action-runner.ts`, `hub-copy-registry.ts`, `hub-i18n-core.ts`,
  `hub-i18n-docs.ts`, `hub-i18n-guides.ts`,
  `hub-i18n-localization.ts`, `hub-i18n-assistant.ts`,
  `hub-i18n-workloads.ts`, `hub-localization-panel.ts`,
  `hub-workflow-catalog.ts`, `hub-workload-runtime.ts`,
  `hub-workload-list.ts`, `hub-workload-panel.ts`,
  `hub-library-controls.ts`, `hub-streaming-runtime.ts`,
  `hub-streaming-setup.ts`, `hub-startup-phases.ts`,
  `hub-localized-shell.ts`, `hub-assistant-shell.ts`,
  `hub-bundles-copy.ts`, `hub-library-copy.ts`,
  `hub-workspace-groups.ts`, plus direct project/runtime/workload/desktop
  action handlers.
- `ui/`
  Tauri-facing JavaScript, HTML, CSS, and generated output consumed by the
  desktop shell.
- `ui/shared/`
  Generated shared desktop files synchronized from `apps/desktop-shared`.
- `scripts/compile-ui.mjs`
  Compiles Hub-owned TypeScript into `ui/` before smoke tests or packaging.

Do not edit generated TypeScript outputs in `ui/` when a matching source file
exists under `src/`. Update the source and run:

```sh
npm --prefix apps/hub-gui run compile:ui
```

Some `.d.ts` files under `src/` intentionally bridge legacy `ui/` JavaScript
modules while their callers move to TypeScript. Remove those shims as the
matching modules are migrated.
