# Workflow migration: execution receipts and operator handoff

2026-12-27 (local), development tree based on daji 3.10.5, commit
`0bd353a2aa386241a4efebdcdd346e3246e61da6`. Synthetic axial bars, isolated
Orchestra and two Rust Agent processes on **one** arm64 Mac. No account,
provider call, installed service, customer data or release artifact required.

## What was checked

There are 101 distinct workflow job IDs in the retained two-run comparison,
**not** 101 designs, hosts or successful solves. The SDK test and the browser
test use separate service lifetimes. Additional reference jobs, polls, internal
operator steps, retries of the test itself and fixture-only tests are not counted.

| Path | Jobs | Evidence |
| --- | ---: | --- |
| Workbench, Rust, Python, Elixir | 72 | 4 clients x 9 comparisons x 2 sides; 60 completed and 12 intentionally failed baselines |
| Stale first read | 4 | One POST per client; wrong ID on first read rejected; direct lookup of each new ID independently completed |
| Lese and visible Workbench | 24 | 12 before/after pairs; all 24 live job IDs agree with the in-progress view and the downloaded report |
| Operator stop | 1 | One real job, terminal reply deliberately held; server completed, client unconfirmed, no paired write |

These are **four execution clients, not four native policy evaluators**.
Workbench and the public Rust SDK compare their own reports after removing
only per-run IDs. Python and Elixir independently submit and read the same
graphs, then the TypeScript checker applies the Workbench policy to those
saved jobs. The checker also compares branch decisions, completed/skipped
nodes and both physical summaries. This is verified evidence, not the
`workbench-headless-cross-language` qualification. Native SDK judgment,
cross-host, installed desktop and cloud-model coverage are not implied.

## Decisions and independent checks

- Workflow B: 100 and 150 N passed. At 160 N the migration changed the branch
  from first-stage completion to a second ramp. Terminal thin-bar force went
  from 320 to 640 N, displacement from 3.047619e-7 to 6.095238e-7 m and stress
  from 64,000 to 128,000 Pa (allowed stress change 641 Pa). Both numerical
  checks and both branch checks blocked it. The revised first-area factor
  (1.1) passed all three cases.
- Workflow C: a deliberately invalid string scale in the old graph failed.
  A successful migrated result never substituted for that missing baseline;
  the pair was blocked without fabricated numbers.
- For all successful readbacks, infer the terminal load and area from the
  submitted graph, not the reported displacement. Independently check tip
  `FL/(AE)`, stress `F/A`, reaction `-F` and energy `F^2 L/(2AE)` for both bars
  with relative difference below 1e-10. The retained representative trace has
  30 bar results, maximum relative difference 4.45e-16 or less. Each other
  client's trace matched it. This is not an experimental validation.
- The stale test forwards one real submission and substitutes a different
  completed job for its first status read. Each caller stopped at unknown
  outcome. No second write or fallback to the stale payload. The test, not
  the failed operation, then reconciled directly against the original server.
- Separate graphical check: the 0.5 to 0.75 area-factor migration was
  deliberately assessed under a strict policy at 100 through 210 N in
  10 N steps. All 12 pairs blocked; 160 through 210 N changed branches.
  Before the layout fix 8 of 24 current rows and zero live IDs were in view.
  Afterwards all 24 live IDs, scenario names, sides and stop controls were
  independently sampled before the corresponding terminal response.
  The four Lese report parts equal the GUI export. Stopping while a write is
  outstanding does not cancel it on the Agent or regrant execution on reconnect.

## Replay

Use a disposable development checkout with the normal compiled test dependencies
(Orchestra, Agents, frontend, Chromium, runner, Jason and Python). From
`sdks/elixir` run `MIX_ENV=test mix test` to prepare the SDK beams. Back at the
root, the existing opt-in harnesses provision private test services:

```text
cargo build --locked --manifest-path sdks/rust/Cargo.toml --example workflow_gate
KYUUBIKI_GATE_SDK_PARITY=1 cargo test --locked --manifest-path workers/rust/Cargo.toml -p kyuubiki-cli --test headless_live parallel_solves::workbench_rust_gate_parity -- --exact --ignored --nocapture
cargo test --locked --manifest-path workers/rust/Cargo.toml -p kyuubiki-cli --test headless_live parallel_solves::workbench_lese_gate_readback -- --exact --ignored --nocapture
```

Set `KYUUBIKI_LESELANG_ROOT` to the pinned Lese 0.5.1 checkout
(`4b6811bfbfe26633be40aa3574d4f8f59c853f05`) and optionally
`KYUUBIKI_PANEL_SHOTS` to an empty local capture directory for the browser run.
The recorded runs used `withStudyServices` from
`tests/integration/hub-research-live.shared.mjs` with the same frontend
tests on its temporary port. See
[the SDK oracle](../apps/frontend/test/support/portable-gate-receipts.ts),
[the two workflows](../apps/frontend/test/workflow/workbench-workflow-subgraph-trial.test.ts)
and [the browser assertions](../tests/integration/workbench-ui-leselang-gate.test.mjs).
Require the `portable-receipts` and four `portable-stale` records, the 24-job
and stop diagnostics, and no skipped target. Default unit runs alone do not
supply this evidence.

## Large result windows

A separate direct-mesh microbenchmark read the last 24 records from a synthetic
50,000-record result in a debug build. The old median was 83.611 ms; four new
medians ranged from 0.143 to 0.315 ms (one warm-up and 11 samples each). This
measures a local gateway request, serialization and response parsing, **not**
solver time, network throughput or frame rate. The immutable stored result
survives cache eviction while the reader owns it. A test verifies reference
identity and another retrieves 2,001 entries through the 1,000-entry cap.

```text
cargo test --offline --locked --manifest-path workers/rust/Cargo.toml -p kyuubiki-desktop-runtime --lib direct_mesh_gateway::durable_tests::result_tests -- --include-ignored --test-threads=1 --nocapture
```

The Workbench and SDK tests also inject duplicated, inconsistent and out-of-order
pages. A shorter collection may legitimately end first; its empty page starts at
its actual total. Only a confirmed pair may update the displayed range and cache.
Compare separately with the [six-support handoff](workbench-optical-handoff-20261227.md).

## Reopen and inspect: table, geometry and saved values

Separate macOS development runs, not additional workflow receipts above.
Production frontend export in Chromium, temporary Orchestra and two local Rust
Agents. Each 1D batch submitted two jobs; each Agent started one. Each 3D batch
submitted one job, on **one** Agent. Read-only clients, browser sessions, viewport
updates and VM calls are not additional solves. Every run begins with fresh
service state. The browser faults below are deliberately injected reads only.

| Run IDs | Physical check | Result |
| --- | --- | --- |
| `b1335971890f543b`, `aeeea253e4364e3e` | 1 m bar, unit area, k=2, 70 to 20 and 30 to -20, no sources | Linear temperature, +100 W/m² flux, including signed cold-end readout |
| `9b8ce038fd01eaa9`, `9ff998b946d7752a` | Cantilever, E=200 GPa, I=1e-8 m⁴, -3 N, span 1 and 0.8 m | Tip Uy -0.500 and -0.256 mm, peak absolute shear 3 N and moment 3.0 and 2.4 N·m |
| `047936cc482fa20d`, `82759bbfb7cfea7c` | Each job has 144 independent supports in a 3D truss, all z fixed | 432 nodes and 288 members; 48 overlapping members checked on both pages |

For each 1D job the three SDKs fetched the very same job ID from the result API.
Each read 240/240/21 node rows and 240/240/20 member rows. This is 4,004 distinct
rows, **12,012 row comparisons** over 72 SDK pages. The largest errors vs the
analytic fields were 3.063e-12 in temperature, 1.507e-10 W/m² in heat flux,
2.133e-10 m in Uy and 2.678 Pa in bending stress (upper bounds, rounded up).
The browser navigated the non-aligned last page and back, recovered from one
wrong element without an automatic retry, checked the endpoint outside the
node page, then compared the selected tip, details and export preview. A bar
must not fall back to the plate preview, nor may a solver maximum be relabeled
as an arbitrary field.

### Spatial handoff

Each batch repeats the [six holders](workbench-optical-handoff-20261227.md)
eight times per load. At 120.12 N only 01/02/04 pass; at 120 N add 05/06;
at 60 N all six pass. This is not a coupled array or a hardware measurement.
The signed net load is -14,405.76 N in Y. Maximum displacement 0.463628217 mm,
peak absolute stress 26.324707 MPa, energy 2.804822533 J. Independent equilibrium
and virtual work gave errors below 1.2e-15 mm per displacement component and
2.9e-14 MPa per member. Compare the measured energy with half the load work.

- The production app reads the job from History. Checked original and 24x
  deformed WebGL coordinates and colors, including the shared 48 members.
  With deformed-only active the tip and both bars' pick surfaces followed the
  displayed position to within 0.001 SVG unit. In overlay the base remains
  selectable. These checks observe WebGL draw inputs and SVG targets, not a
  pixel-perfect renderer certification.
- From an 8x view at n431, the pinned Lese VM selects loads across pages, turns
  to isometric, returns to top, then explicitly frames selection. Each action
  requires confirmation and a separate read before the next action. The axis
  projection changes, not just the view name. All 144 loaded nodes and 288
  unique members are present at focus, with mean 0.369596 mm, peak 0.463628 mm.
  No active dot overlaps the readout at 1320 x 800. Previously six did; the
  previous zoomed tail could also show isolated dots with no connected members.
- A second session deliberately duplicates a row and, separately, doubles
  e287 stress without changing ID or connectivity. Both reads must fail
  without moving off n2. A delayed page change to n431 is interrupted by
  picking n161, then interrupted again by reselecting n161. Both late replies
  must leave rows 1-240 and the same n161 reading; only an explicit retry may
  select n431 on rows 193-432. A genuine draft at n429 blocks a new VM visit.
  A normal study pick must not start, modify or erase a draft.

### Reproduce the window checks

Use the repository's built local test services, Chromium, official SDKs,
and the Lese checkout/worker at `4b6811bfbfe26633be40aa3574d4f8f59c853f05`.
Run `npm run build` in `apps/frontend`, and `MIX_ENV=test HEX_OFFLINE=1 mix compile`
in `sdks/elixir` with dependencies cached. Set `KYUUBIKI_LESELANG_ROOT` to that
checkout; omitting it skips the VM and does **not** count as the spatial check.
Use new output directories from the repository root:

```text
KYUUBIKI_PANEL_SHOTS=outputs/windows/base node tests/integration/workbench-result-window-live.mjs --sdks
KYUUBIKI_PANEL_SHOTS=outputs/windows/shifted node tests/integration/workbench-result-window-live.mjs --sdks --shifted
KYUUBIKI_PANEL_SHOTS=outputs/windows/array node tests/integration/workbench-optical-window-live.mjs
```

Check each [1D run](../tests/integration/workbench-result-window-live.mjs)
for `windows.json` with three readers per ID, and the
[spatial run](../tests/integration/workbench-optical-window-live.mjs) for
a successful exit, four confirmed Lese receipts in `spatial.json` and an
empty `covered` list. The driver uses deterministic proposals, not a provider.
No installed app, cross-host or model-authored qualification is claimed.
