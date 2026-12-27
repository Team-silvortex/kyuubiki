# System Overview

Kyuubiki is a programmable FEM system. The same engineering problem can
start as a human edit, an approved model proposal in Hub, or a headless
program. The solver still receives typed inputs. Neither a model's answer
nor a green dashboard is evidence that a particular design was solved.

## Product boundary

| Question | Owner | What crosses the boundary |
| --- | --- | --- |
| What is the goal, and what did the operator approve? | [Hub](hub-architecture.md) | Request, selected route, limits and a scoped visit; not the provider key |
| What can actually run here? | [Installer](installer-remote-control.md) and the runtime | Deployment state, checked peers and capabilities; not authority to edit the project |
| What exactly changed? | [Workbench](current-architecture-map.md#approved-study-path) | Project, model version, inputs with units, job and verified result |
| Where is the job run and retained? | [Orchestra or direct Agent](agent-orchestrator-boundary.md) | A control-plane record or a direct solver reply, not interchangeable persistence |
| What computation happens? | Rust Agent, engine and operators | Accepted task, numerical result and diagnostics |

These are responsibilities, not a requirement to run every process.
[Headless clients](book-ch06-sdk-surfaces.html) do not need a desktop,
a language model or a Lese interpreter. The Rust Worker SDK adds operators,
not GUI controls. See [application boundaries](app-runtime-boundaries.md)
and the [source map](repository-structure.md).

## From a request to a result

1. **Describe or build.** From [Hub Home](tutorial-first-research.html#study-request),
   review a request before approving it. A preset, a blank-project Harness
   study and an editable [operator graph](workflow-graph.md) are different
   starting points.
2. **Check the actual route.** In a desktop study, match the requested
   operation to the editor and available Agents. A running process alone
   is not sufficient. The model proposes; the host decides what may execute.
3. **Keep evidence with the right version.** In the Harness workflow,
   Workbench compares the saved model to the submitted inputs and reads
   the completed job independently before another trial. A missing write
   receipt calls for [reconciliation](tutorial-recovery.html), not a new submission.

A project stores editable intent. An operator graph describes **what to
compute**. A Lese program describes **how to operate granted controls**.
A job receipt records **what happened**. Sharing a project or a script
does not transfer approval, sign-in state or an active run.

## Runtime split

### `orchestrated_gui`

The current default product mode:

- browser workbench
- Elixir/Plug orchestrator
- one or more Rust agents
- SQLite or PostgreSQL persistence

This mode is the best fit for:

- local workstation use
- central cluster control
- persistent projects, jobs, and results
- watchdog and administrative workflows

### `direct_mesh_gui`

A lighter path where the GUI uses a direct gateway to reach Agents:

- browser workbench
- A direct-mesh gateway suited to the selected deployment
- one or more headless Rust agents

This mode is the best fit for:

- LAN solver clusters
- lower-latency direct solve experimentation
- environments where Orchestra should stay out of the execution hot path

### `headless peer mesh`

A Rust Agent can run without any GUI. Standalone and peer Mesh do not
require Orchestra; an orchestrated Agent is bound to a control plane.
A direct connection does not silently change that authority.

For authority rules around peer mesh versus orchestrator-managed nodes, use:

- [agent-control-authority.md](agent-control-authority.md)
- [headless-agent-contract.md](headless-agent-contract.md)

## Responsibilities by layer

### Frontend GUI

Owns product interaction and runtime selection, but not runtime architecture.
See [app-runtime-boundaries.md](app-runtime-boundaries.md).

### Control plane

Owns job submission, persistence, routing, watchdog work, and remote-agent
coordination.

### Solver data plane

Owns FEM kernels, solver RPC, progress signaling, cluster self-description, and
compute-side benchmarking.

For the stricter runtime-side split between control plane, agents, frontend
gateways, and headless callers, use
[agent-orchestrator-boundary.md](agent-orchestrator-boundary.md).

## Shared contracts

The layers intentionally meet at protocol edges rather than shared runtime
implementation:

- `kyuubiki.control-plane/http-v1`
- `kyuubiki.solver-rpc/v1`
- versioned JSON schemas in `schemas/`

See:

- [protocols.md](protocols.md)
- [security.md](security.md)
- [operations.md](operations.md)
- [installer-remote-control.md](installer-remote-control.md)
