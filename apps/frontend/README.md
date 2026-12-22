# Frontend Workbench

`apps/frontend` is the browser-facing workbench.

Its implementation and visual direction should follow:

- [docs/philosophy.md](../../docs/philosophy.md)
- [docs/frontend-style.md](../../docs/frontend-style.md)
- [docs/frontend-implementation.md](../../docs/frontend-implementation.md)

The workbench is now expected to support two runtime shapes over time:

- `orchestrated_gui`
  Uses the Phoenix control plane as the primary API and cluster coordinator.
- `direct_mesh_gui`
  Talks directly to headless Rust solver agents on a LAN peer mesh when a
  central orchestrator is not required. Outside `local` deployment mode, this
  path should be treated as an explicit opt-in and not a default exposure.

Key subtrees:

- `src/app/`
  Next.js app entry points and global styling.
- `src/components/workbench/`
  Domain-specific workbench surfaces such as viewport, inspector, report, and
  object-tree panels.
- `src/components/ui/`
  Generic reusable UI primitives.
- `src/lib/`
  Browser-side API clients, import/export helpers, materials, and model logic.
- `src/lib/scripting/`
  Pwdt (Python WASM DSL Tooling) helpers for frontend automation, plus separate
  headless service action contracts for the SDK-side workflow builder.
- `public/models/`
  Sample models bundled with the frontend.

Automation support:

- The System panel now exposes `Pwdt`, a Python WASM DSL Tooling surface
  powered by Pyodide for frontend automation inside the browser.
- The same area also exposes a separate headless SDK workflow builder for
  service-side and solver-side automation that bypasses the frontend UI.
- The assistant surface now supports two execution modes:
  `local` for built-in rule/diagnostic guidance, and `llm` for OpenAI-compatible
  remote model planning.
- In the Workbench assistant, a plan must be reviewed and approved for the
  current workspace. If the input, project or execution target changes, request
  a fresh plan instead of applying the old one.
- **Stop** hands the editor back immediately. It does not cancel a submitted
  solve or undo a save. Check the job before deciding whether to cancel it.
  **Rollback** restores only the latest eligible editor snapshot, never a
  backend write or a later manual edit.
- Frontend operations are registered behind a script action bridge so browser
  workflows can be automated without coupling to backend internals.
- The scripting bridge exposes live state polling helpers such as
  `wait_until`, `wait_for_job_done`, and `wait_for_message`.
- Scripted frontend actions are recorded into a lightweight action log inside
  the script panel so future assistants can replay or audit what they did.
- The first Pwdt script run downloads the Pyodide runtime into the browser
  cache.

This app should stay API-driven. It should consume control-plane, solver-RPC,
and schema contracts rather than backend implementation details.

For state ownership, adding a script action and testing late replies, see
[Workbench ownership and takeover](../../docs/frontend-implementation.md#workbench-ownership-and-takeover).

## Workflow Preflight

Before promoting workflow-heavy UI changes, run the workflow guard chain from
`apps/frontend`:

```bash
npm run check:workflow-preflight
```

This currently covers:

- workflow unit tests
- topology regression checks
- workflow search and layout guard checks across desktop and phone widths

For browser-backed layout guards, start the native local stack from the
repository root so the static Workbench and its API routes use the same gateway
as a packaged desktop build:

```bash
./scripts/kyuubiki start-local
```

Then run the preflight command in a separate shell. Use `npm run dev` only for
isolated UI hot-reload work; it is not the installed runtime contract.
