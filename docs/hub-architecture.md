# Kyuubiki Hub

Hub is the desktop entry point. A person can describe a study, open a project
or inspect services here. The project editor is Workbench, installation and
repair belong to Installer, and the Rust Agent runs the solver. **Closing a
window, stopping a job and accepting a result are three different decisions.**

## From Home to a checked result

[Start on Home](tutorial-first-research.html#study-request). A request should
name the object, units, loads, limits and what counts as a better design. An
input method can help compose it. Committing text does not authorize a model
call, create a project or start a service.

![Hub showing a 180 N request, the selected Lese stand preset and Review plan](assets/screenshots/hub-study-request.png)

The screenshot shows an **explicit preset**, not proof that the planner
invented a design. Choose the route according to what needs to vary:

| Entry | What is fixed | What can change |
| --- | --- | --- |
| Harness, the default | Host tools, actual solver capabilities and approved limits | The model proposes inputs for a new study and can revise a checked trial |
| Advanced → Study type | A [known procedure](../apps/hub-gui/src/hub-study-routes.ts), controls and budget | The user edits parameters; the selected procedure determines the planner and permitted steps |
| Open an existing project | The selected project and handoff | Continue work in Workbench without authorizing AI |
| Model control | The connection editor | Configure a model independently of running a study |

### How a Harness trial moves through the system

1. **Review.** The [composer](../apps/hub-gui/ui/hub-study-composer.js)
   preserves the draft. The [preview](../apps/hub-gui/ui/hub-study-view.js)
   displays the destination and [limits](../apps/hub-gui/ui/hub-study-plan.js).
   The plan contains data, not a runner, API key or grant. Changing the
   estimate must not read the key field.
2. **Approve.** The [controller](../apps/hub-gui/ui/hub-research.js)
   rechecks the inputs and destination after any trust prompt. The approved
   session has a deadline and a finite budget. Switching windows or refreshing
   does not renew either. A prior receipt takes precedence over a new request.
3. **Plan.** The [Harness](../apps/hub-gui/ui/hub-harness.js) offers the
   intersection of [editor tools](../apps/desktop-shared/src/harness-tools.ts)
   and available solvers. Ten model calls and six solves are ceilings, not
   targets. Asking a question or stopping as unsupported is a valid outcome.
   Model requests can incur charges even if no solve follows.
4. **Visit.** [Route inspection](../apps/hub-gui/ui/hub-lese-route.js)
   checks the selected peers via Installer. A changing pool cannot be treated
   as the same observation. [The study window](../apps/hub-gui/ui/hub-study-window.js)
   and [channel](../apps/hub-gui/ui/hub-study-channel.js) connect Hub to
   Workbench. Hub does not keep a second editable copy of the project.
5. **Verify.** [Workbench](../apps/frontend/src/lib/scripting/harness-editor-session.ts)
   creates a project for the first accepted trial and a separate model for
   each trial. It checks the saved version and reads the completed job
   independently, including its physical inputs, result and serving Agent.
   Only verified trials are eligible for comparison.
6. **Report.** The [usage ledger](../apps/hub-gui/ui/hub-study-usage.js)
   leaves totals unknown if any provider count is incomplete. The
   [offline report](../apps/hub-gui/ui/hub-harness-report.js) is distinct
   from a project save. A failed export does not invalidate a completed job
   or authorize another solve.

The standard Harness path validates a structured proposal and uses
host-provided Lese visits. The development option **Let the model write
Lese scripts** also checks [driver and proposal programs](../apps/hub-gui/ui/hub-harness-lese.js).
It is not a general script console. A rejected draft may be corrected once
within budget. A connection failure or uncertain write is not a rejected draft.
See [the Hub source guide](../apps/hub-gui/README.md) for the separate
two-planner preset contract.

## Recover without guessing

| Observation | Next action | Do not infer |
| --- | --- | --- |
| Processes running, no compatible Agent | Check **Installer → Services**, then verify the pool again | Process count is enough to solve |
| Provider or transport error | Check the protocol, route, chosen model and reported status | A request was free or must be sent again |
| User takes over or edits | Inspect the current project and reconcile pending jobs before continuing | Old replies can restore an earlier editor state |
| Save or submit not confirmed | Check the project version, pending saves and job receipt in Workbench | A missing reply means no write happened |
| Job verified, requested view not confirmed | Inspect the saved result; report the missing viewport evidence separately | The solve failed or the visual handoff succeeded |

See [recovery](tutorial-recovery.html) and the [architecture map](current-architecture-map.md#approved-study-path)
for the applicable checks. A headless program need not open Hub.

## One connection, not one key per window

Model control and AI study share a connection editor. A session key expires
with the session. **Save on device** binds a saved credential to its HTTPS
endpoint and protocol through the [native owner](../apps/hub-gui/src-tauri/src/model_credential.rs).
A saved revision is not a model permission, API quota or billing check.
A device prompt may still be required. Do not put secrets in a script,
project, report or VM handoff. See [credential storage](security.md#credential-storage-stance).

## Where to change behavior

- **Home** owns the request, recent projects and the next action. Keep
  additional controls behind **Advanced**. The [shell](../apps/hub-gui/ui/index.html)
  routes **Runtimes**, **Deploy**, **Observe** and **Tools** separately.
- **Workbench** owns editing, workflow definitions, project assets and results.
  **Installer** owns setup, repair, paths and deployment. Native applications
  remain separate even when one automation visits all three.
- **Orchestra** is a runtime target, not another name for Hub. Local, remote
  and direct operations have different [authority](agent-control-authority.md)
  and persistence. A direct solve does not imply a saved project.
- **Tests:** [dependency direction](../tests/integration/desktop-gui-call-chain-contract.test.mjs),
  [route and budget parity](../apps/hub-gui/test/hub-study-intent.test.mjs),
  [browser behavior](../tests/integration/hub-study-layout.test.mjs).
  Fixture tests do not certify an installed application or a paid model.
