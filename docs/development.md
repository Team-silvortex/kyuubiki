# Development Notes

Use this document for the day-to-day contributor workflow: where to start,
which launcher to reach for, and how to keep changes aligned with the current
repo shape.

Use these companion docs when you need deeper detail:

- [repository-structure.md](repository-structure.md)
  directory ownership and generated-path boundaries
- [testing-and-ci.md](testing-and-ci.md)
  verification entrypoints and smoke layout
- [operations.md](operations.md)
  deployment modes, runtime switches, and operator flows
- [frontend-style.md](frontend-style.md)
  visual/UI language
- [frontend-implementation.md](frontend-implementation.md)
  frontend component, state, and helper boundaries

## Working posture

The default development style remains TDD-first. New behavior should start with
a failing test before production code changes.

Use these baseline docs to stay aligned:

- [philosophy.md](philosophy.md)
- [current-line.md](current-line.md)

## Repository conventions

- Put BEAM application code under `apps/web`
- Put browser UI code under `apps/frontend`
- Put shared desktop UI helpers under `apps/desktop-shared`
- Put hub GUI code under `apps/hub-gui`
- Put installer GUI code under `apps/installer-gui`
- Put workbench GUI code under `apps/workbench-gui`
- Keep shared contracts in `schemas`
- Keep deployment descriptors in `deploy`
- Keep Rust crates under `workers/rust/crates`
- Treat result artifacts (`uploads/`, `storage/`, `artifacts/`, `checkpoints/`)
  as runtime output, not source-controlled assets
- Treat `tmp/` and `dist/` as generated/runtime directories
- Reach first for `make tdd-web` or `make tdd-rust` instead of editing code
  without a failing test
- Keep Rust source and test files under the `800` line ceiling; use
  `make audit-rust-lines` before wrapping structural refactors
- Prefer extending existing tokens, contracts, and module boundaries before
  inventing parallel patterns

## Unified entry point

Use `./scripts/kyuubiki` as the top-level local launcher.

- `./scripts/kyuubiki smoke` runs the current Elixir -> Rust integration flow
- `./scripts/kyuubiki sdk-smoke` runs the Python / Elixir / Rust SDK smoke suite
- `./scripts/kyuubiki frontend-test` runs frontend typecheck plus production build verification
- `./scripts/kyuubiki workflow-preflight` runs the workflow topology plus browser-backed search/layout guard suite
- `./scripts/kyuubiki hot-local` runs the full local dev stack with restart-on-change
- `./scripts/kyuubiki hot-cloud` runs the full cloud/postgres dev stack with restart-on-change
- `./scripts/kyuubiki hot-distributed` runs the distributed control-plane dev loop with restart-on-change
- `./scripts/kyuubiki hot-web` watches and restarts the Elixir control plane
- `./scripts/kyuubiki hot-agent` watches and restarts the Rust solver agent
- `./scripts/kyuubiki worker -- --job-id demo --project-id p1 --case-id c1 --steps 3`
  runs the Rust worker directly
- `./scripts/kyuubiki playground` serves the in-browser FEM playground through the
  Elixir app on `http://127.0.0.1:4000/playground/`
- `./scripts/kyuubiki frontend` refreshes the static export when needed, then
  serves it through the native Rust gateway on `http://127.0.0.1:3000`
- `./scripts/kyuubiki test` and `./scripts/kyuubiki verify` wrap the repo checks

This is intentionally a host-native launcher rather than a container-first one.
Right now the project is optimizing for local iteration, local IPC evolution,
and mixed-platform development more than environment isolation.

## Development disk use

Rust development builds retain line tables for backtraces instead of full
variable debug information. Third-party dependency debug information is omitted.
Test builds disable incremental compilation, since the many integration test
executables otherwise retain separate object caches. Ordinary development
builds still use incremental compilation. Release profiles are unchanged.
The standalone Rust SDK uses the same development/test defaults.

Use `make disk-usage` to preview regenerable caches, and `make clean-dev-cache`
to remove them after builds and frontend development servers have stopped.
Both use the native `dev-disk` command. Its default is preview-only:

```text
./scripts/kyuubiki dev-disk
./scripts/kyuubiki dev-disk --apply
./scripts/kyuubiki dev-disk --apply --test-binaries
```

Cleanup is limited to known Cargo debug incremental directories, leftover
`*.rcgu.o` files, and `apps/frontend/.next/cache`. In `debug/examples`, object
files must also match a hashed Cargo target with a dep-info companion.
`--test-binaries` additionally removes hashed executables with Cargo dep-info
companions in `debug/deps` and `debug/examples`. It retains named examples, dependency
libraries and metadata, top-level native tools, release caches, source files,
checked-in evidence, generated exports and installed applications. Cargo output
locks prevent cleanup during a Rust build; tracked files or symlinked cache
ancestors cause refusal. The next affected build regenerates removed artifacts.

If old hashed libraries and metadata dominate the checkout after many revisions,
first preview `./scripts/kyuubiki dev-disk --cold-debug`. After stopping local
builds, tests and frontend development servers, add `--apply` to run it. This
also removes the hashed example executables and the allowlisted debug profiles' entire `deps`, `.fingerprint` and
`build` directories together. The next build recompiles its dependencies; use
the ordinary warm cleanup during daily iteration. Named top-level executables,
release/packaging outputs, installed runtimes, credentials and research records
are outside the cold cleanup. No global Cargo, npm or browser cache is purged.

Preview sizes are logical bytes: incremental files can be hard-linked to the
objects in `deps`, so summing them overstates freed disk space. Measure actual
space with filesystem usage before and after cleanup. Repeated on-disk test
fixtures are disposable during development; retain compact results and their
reproduction commands instead of copying large meshes or whole build trees.

## Default loops

The shortest useful loops are:

- `make hot-local`
  full local workstation loop
- `make hot-cloud`
  full PostgreSQL-backed cloud loop
- `make hot-distributed`
  distributed control-plane loop
- `./scripts/kyuubiki test`
  broad repository test pass
- `make audit-rust-lines`
  Rust module size guard for the `800` line ceiling
- `./scripts/kyuubiki verify`
  higher-confidence pre-merge check with organization, dependency, SDK, and
  benchmark gates

For exact runtime/storage mode details, use
[operations.md](operations.md).

## TDD Workflow

1. Write the smallest failing test for one behavior
2. Make it pass with the minimum implementation
3. Refactor with the test suite still green
4. Run `make verify` before wrapping the change

Prefer these first targets when choosing the first failing test:

- `Elixir`
  job validation and lifecycle transitions, orchestration-side progress
  application, worker adapter behavior, and UI/control-plane boundary cases
- `Rust`
  protocol/domain invariants, solver progress semantics, transport parsing,
  checkpoint/retry, and cancellation edge cases

Keep the loop behavior-focused:

- one failing test should correspond to one behavior change
- prefer behavior tests over implementation-detail tests
- reproduce a bug with a regression test before fixing it
- when shared contracts move, update both runtimes if both consume them

Fast verification shortcuts:

- `make tdd-web FILE=test/kyuubiki_web/jobs/store_test.exs`
- `make tdd-rust FILTER=protocol`
- `make test`
- `make verify`

When the change is workflow-heavy in `apps/frontend`, add one more pass:

- start the native local stack with `./scripts/kyuubiki restart-local`; use
  `npm run dev` only for isolated UI hot-reload work
- run `./scripts/kyuubiki workflow-preflight`

## Active development priorities

1. Push the Rust solver path toward stable `10k`-node single-machine targets
2. Expand distributed orchestration and remote solver deployment flows
3. Keep the frontend chunk-aware and viewport-driven for larger models
4. Preserve engine-style decoupling between browser, control plane, and solver
