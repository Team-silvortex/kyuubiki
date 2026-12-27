# Contributing

## Default Workflow: TDD

This repository uses test-driven development by default.

For every behavior change:

1. Write or extend a test that captures the new behavior
2. Run the smallest possible test scope and watch it fail
3. Implement the minimum code needed to make it pass
4. Refactor while keeping the test suite green
5. Run the full verification pass before finishing

## Definition of Done

A change is not done until all of the following are true:

- the behavior is described by a test
- the smallest relevant test passed during implementation
- the full suite passes locally
- formatting checks pass locally
- docs or schemas are updated when contracts changed

## Development Data And Disk Budget

Development fixtures and synthetic research runs are disposable by default. Preserve
source, contracts, fixture generators, regression tests and concise verification logs,
not a new full source/database/archive copy for every patch or test run. Reuse isolated
test workspaces and shared toolchain/build caches when their owners are idle. After a
run finishes, remove its generated payloads and temporary stores; keep a small failure
fixture only while needed to investigate a defect. Do not back up cleanup candidates.

For disposable legacy data, stop all writers and use a fresh empty test database rather
than backing up and migrating each generation. Backup and copy migration are opt-in
when retaining valuable or non-reproducible data, or explicitly testing migration.
This policy does not enable automatic deletion of unknown projects, shared caches,
credentials or live databases. Cleanup must name its owned targets, check active use,
and leave the project reproducible. It is not a global Docker prune or a Git-history
rewrite. See the [data lifecycle policy](docs/data-lifecycle.html#development-retention).

## Useful Commands

- `make tdd-web FILE=test/kyuubiki_web/jobs/store_test.exs`
- `make tdd-web TEST="--only focus"`
- `make tdd-rust FILTER=solver`
- `./scripts/kyuubiki smoke`
- `./scripts/kyuubiki sdk-smoke`
- `./scripts/kyuubiki frontend-test`
- `./scripts/kyuubiki workflow-preflight`
- `./scripts/kyuubiki worker -- --job-id demo --project-id p1 --case-id c1 --steps 3`
- `make test`
- `make test-sdk`
- `make test-frontend`
- `make workflow-preflight`
- `make test-integration-api`
- `make verify`
- `make benchmark-compare PROFILE=medium`
- `make benchmark-report PROFILE=10k`
- `cd apps/frontend && npm run typecheck`

## Changing a study

Start from the [modeling path](docs/current-architecture-map.md#workbench-modeling-path).
For shared SDK changes, follow [the binding checklist](sdks/README.md#changing-a-shared-fem-binding);
`./scripts/kyuubiki sync-sdk-solvers --check` detects stale client tables without writing them.

From the repository root, start with the smallest relevant group:

```sh
./scripts/kyuubiki frontend-unit-test workbench-active-study workbench-heat-plane-contract workbench-viewport-space
./scripts/kyuubiki frontend-unit-test durable-direct-run workbench-study-run-backend-service workbench-script-nav-controller
./scripts/kyuubiki frontend-unit-test workbench-project-storage-controller workbench-project-analysis-reader workbench-job-history-controller
```

For a local UI loop, after installing frontend dependencies and the Playwright
browser, use the short names of suites that call `installProjectWorkbenchTestHooks()`:

```sh
node tests/integration/workbench-ui-quick.mjs load-cases archive-reopen viewport-priority
```

This compiles one fresh, temporary editor for the batch. Each file still runs
in its own process with its own mock backend and browser. It stops on the first
failed file. Reproduce failures independently with e.g.
`node tests/integration/workbench-ui-load-cases.test.mjs`. The quick path is
not a solver test and does not replace the isolated CI runs.

For a routing or persistence change, also exercise the **built** Workbench.
Use a fresh frontend export (`npm run build` in `apps/frontend`), the release
`kyuubiki-cli` and `kyuubiki-runtime` binaries in `workers/rust/target/release`,
compiled `MIX_ENV=test` dependencies and app in `apps/web`, and a Playwright
browser. From the root:

```sh
node tests/integration/workbench-direct-study-live.mjs
node tests/integration/workbench-history-live.mjs
```

Each command runs disposable local Agents, a test Orchestra and a temporary
SQLite library. The first checks refusal across clusters and compares the same
model through both routes on a single cluster. The second reopens saved jobs
and checks the project export without resubmitting. Both print their evidence
directory under `outputs/`. These are not installed desktop or remote-host
tests and do not replace the full regression suite.

## PostgreSQL Mode

The Elixir orchestrator can run against PostgreSQL for durable job/result
storage.

Example:

```bash
cd <repo>
KYUUBIKI_STORAGE_BACKEND=postgres \
DATABASE_URL=ecto://postgres@127.0.0.1:5432/kyuubiki_dev \
./scripts/kyuubiki start
```

If your local database requires a password, inject it from an untracked local
environment or secret store instead of committing it into examples.

Without an explicit backend, local development uses SQLite. Web tests get a
disposable SQLite directory unless `SQLITE_DATABASE_PATH` is explicitly supplied.
Memory/JSON is opt-in with `KYUUBIKI_STORAGE_BACKEND=memory`; use a fresh disposable
`KYUUBIKI_DATA_DIR` for tests, not installed runtime or research data. See
`apps/web/config/runtime.exs` for the authoritative defaults.

## Test Placement

- Elixir unit and integration tests go under `apps/web/test`
- Rust unit tests live next to code, integration tests go under each crate's `tests/`
- frontend build/type validation lives under `apps/frontend` and should use `npm run build` plus `npm run typecheck`
- workflow-heavy frontend changes should also run `npm run check:workflow-preflight` with `npm run dev` running in a separate shell
- Shared contract changes should be covered in both stacks when relevant
