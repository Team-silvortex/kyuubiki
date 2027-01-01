<img align="right" src="assets/icons/app/kyuubiki.png" width="76" height="76" alt="">

# Kyuubiki

**Programmable finite-element simulation · daji 3.10.6.c**

Describe the problem in Hub, build the model in Workbench or drive it from an SDK.
Rust Agents solve the cases. You can inspect the inputs, change the design and
run the same workflow again.

[Quick start](#quick-start) · [Try a study](docs/tutorial-first-research.html#study-request) · [Workbench tour](#inside-workbench) · [SDKs](docs/headless-sdks.md) · [Changes](CHANGELOG.md) · [简体中文](docs/README.zh-CN.md)

## How little aluminium can hold a 120 N load?

> Support an optical target 320 mm from the wall under a 120 N downward load.
> Maximum displacement ≤ 0.45 mm. Maximum axial stress ≤ 50 MPa.
> Choose the layout, mounting spacing and bar sections to minimise volume.

[![Six solver results for an optical target support. Trial 3 exceeds the displacement limit. Trial 6 uses 6.54128 cubic centimetres of aluminium.](docs/assets/optical-support-study.svg)](docs/tutorial-first-research.html#optical-support)

**The lightest design failed.** Trial 3 used just 6.229 cm³, but moved 0.463 mm.
Trial 6 passed by only **2.35 nm**. Trial 2 used **0.12%** more aluminium
than trial 6 and left **6.22 µm** of clearance. Which would you test next?

The model started with a blank project, not a list of designs. Hub turned its
choices into scoped Lese actions, Installer checked the Agent pool and
Workbench read back the solved cases. [Inspect all six trials](docs/tutorial-first-research.html#optical-support)
or [review the four development runs](releases/snapshots/3.10.5.json).
This is a linear truss calculation, not a check of buckling, joints or tolerances.

**What if the load rises by just 0.1%?** On the installed Mac apps, we held
the six designs fixed and changed 120 N to 120.12 N. Trials 5 and 6 crossed
the displacement limit. Workbench returned to trial 2.
[Compare all 12 solves and the independent check](reports/installed-optical-3106.md#two-loads-six-fixed-designs).

<details>
<summary><strong>All six solves finished, but the model never returned a choice. Now what?</strong></summary>

In a separate Mac run, a new model read the six saved results without the
old conversation. It selected trial 6 in **one request, with zero new solves**.
We counted 11 earlier attempts against the allowance before approving the
last one. Six attempts lacked usage details, so **12/12 is not a bill**.
[Check the saved jobs and both exports](reports/installed-optical-cold-resume-3106.md#decision-only-recovery)
or [see when to stop and reconcile](docs/tutorial-first-research.html#optical-final-choice).

[![Reopened report: trial 6 selected using six saved results and no new solves](docs/assets/screenshots/optical-final-choice-3106.png)](reports/installed-optical-cold-resume-3106.md#decision-only-recovery)

</details>

<details>
<summary><strong>Can another model finish the study after you close all three apps?</strong></summary>

In one installed 3.10.6 candidate run, the second model read trials 1–3 from
the project and solved only 4–6. The local services stayed online. Two earlier
projects stopped at 5/6; neither was replayed.
[Read the handoff record](reports/installed-optical-cold-resume-3106.md).

[![Reopened study report showing three recovered trials, three new solves and six results](docs/assets/screenshots/optical-cold-handoff-3106.png)](reports/installed-optical-cold-resume-3106.md)

</details>

<details>
<summary><strong>Try the brief in Hub, or check the six results without an API</strong></summary>

In **Hub → Home**, keep **Harness** selected. Paste the brief and choose **Review plan**.
Check the model and limits before approving a potentially billable run.

```text
Design a planar pin-jointed aluminium support with E = 69 GPa.
Fix both translations at (0, 0) and (0, -h) mm. Choose h from 90 to 190 mm.
Apply 120 N downward at (320, 0) mm. Keep all joints within x = 0..320 mm,
y = -190..0 mm. Choose the joints, connections and integer bar areas (4..40 mm²).
Maximum displacement ≤ 0.45 mm. Maximum axial stress ≤ 50 MPa.
Check the displacement magnitude and the absolute value of axial stress.
Minimise total bar volume. Ignore gravity and buckling. Revise using solved
results and report the lightest feasible design actually solved.
```

The model chose two bars in these trials. Areas are horizontal / diagonal.
A new run can choose another layout or take a different number of steps.

| Trial | h (mm) | Areas (mm²) | Volume (cm³) | Displacement (mm) | Stress (MPa) | Result |
| ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| 1 | 190 | 10 / 10 | 6.92156 | 0.4168485 | 23.5046 | Pass |
| 2 | 190 | 10 / 9 | 6.54940 | 0.4437757 | 26.1162 | Pass |
| 3 | 190 | 9 / 9 | 6.22940 | **0.4631651** | 26.1162 | Over limit |
| 4 | 190 | 9 / 10 | 6.60156 | 0.4363253 | 23.5046 | Pass |
| 5 | 188.25 | 10 / 9 | 6.54139 | 0.4499123 | 26.2959 | Pass |
| 6 | 188.226 | 10 / 9 | 6.54128 | 0.4499976 | 26.2984 | Pass |

This example used a **3.10.4-based development build**, two Agents on one Mac,
seven model calls and six solves. Use the unrounded displacement to judge trial 6:
at three decimals it looks exactly on the limit.

</details>

## Give the next person a working study

[![Workbench: two face loads, a 3D displacement field and the support reaction](docs/assets/screenshots/workbench-workflow-run-solid.png)](docs/tutorial-composite-workflow.html#workflow-run-panel)

A workflow can carry **its own controls and result panel**. Change a force,
inspect the reaction and switch to a stress view without rebuilding the graph.
The example magnifies the **display** by 10⁸. Peak displacement is **1.263372 nm**.

| [Two materials, one temperature curve](docs/assets/workflows/conduction-two-sections.workflow-package.json) | [Two cross sections, one load](docs/assets/workflows/parallel-bars.workflow-package.json) |
| --- | --- |
| [![Temperature at the material boundary is 40 °C](docs/assets/screenshots/workbench-workflow-conduction.png)](docs/tutorial-composite-workflow.html#workflow-run-panel) | [![The thicker bar moves half as far](docs/assets/screenshots/workbench-workflow-run-parallel.png)](docs/tutorial-composite-workflow.html#workflow-run-panel) |

**Try it:** save the [3D solid](docs/assets/workflows/solid-adjacent-faces.workflow-package.json)
or the [conditional load ramp](docs/assets/workflows/bar-load-ramp.workflow-package.json) as JSON.
Import it in **Workbench → Workflow → Builder → Run current draft…**.
[Design the result panel](docs/tutorial-composite-workflow.html#workflow-result-panel) · [Preview a Lese edit](docs/tutorial-composite-workflow.html#lese-parameters)

<details>
<summary><strong>Can the Rust SDK take over halfway through a workflow?</strong></summary>

**One job, three turns.** Workbench paused after 6 nodes. The Rust SDK
continued to 14. A fresh Workbench accounted for all 27: 18 completed,
9 skipped by design. The run used four solves, just like its uninterrupted
control. [Follow the handoff](docs/tutorial-headless-rust.html#study-session)
or [inspect both workflows](reports/tensor-recalibration-20261228.md).

The receipt points back to the original service. It is not a copy of the job.
These development runs used two Agents and one database on a single Mac.
They tested committed pauses, not recovery in the middle of a solve.

[![A separate Workbench draft returned from the Rust SDK, with the three selected supports and the result inspector visible](docs/assets/screenshots/workbench-study-return.png)](docs/tutorial-headless-rust.html#study-return)

The screenshot shows the [single-draft round trip](docs/tutorial-headless-rust.html#study-return), a separate example.

</details>

<details>
<summary><strong>Take the controls while a study is running</strong></summary>

In a Lese study, Installer checks which Agents
will run the study. Workbench shows the model as it changes. Take over there to
correct a load, even if the last save hasn't been acknowledged yet.

[![Workbench in manual control: the load at N2 is now −175 N after a delayed save reply](docs/assets/screenshots/lese-installed-recovery-3103.png)](docs/tutorial-pwdt-automation.html#checkpoint-retries)

**The old save said −140 N. The operator changed it to −175 N.** The late reply
didn't overwrite the draft. A separate restart test recovered the original save
without submitting it twice. The screenshot shows the isolated 3.10.3 Mac
candidate before solving, not a cloud run.

[Try the handoff](docs/tutorial-pwdt-automation.html#hub-lese-mission) · [Check an uncertain save](docs/tutorial-pwdt-automation.html#checkpoint-retries) · [Inspect 24 solves on Mac and Ubuntu](reports/coverage-p0-3103-20261223.md#installer-inspected-target-to-dispatched-job)

</details>

<details>
<summary><strong>Three stands. Nine solves. One design passed.</strong></summary>

**daji 3.10.3 study** · The model wrote Lese for a blank project from the
mounting points, loads and limits. Workbench displayed each design as Rust
Agents on a Mac and Ubuntu solved it. To try this preset now, open **Hub →
Home → Advanced → Study type**, select **Lese · 3D stand** and choose **Review plan**.

[![The instrument stand in Workbench: design 1, load V2, axial stress, with three designs ranked below](docs/assets/screenshots/hub-lese-stand-review.png)](docs/tutorial-pwdt-automation.html#hub-lese-mission)

**The last solve was V9. The one worth inspecting was V2.** Only design 1
passed all three loads. Workbench returned to the saved case that governed
the result: **0.03364 mm** displacement and **8.438 MPa** axial stress.
The screenshot shows a pre-release 3.10.2 development build with a self-hosted
model. This linear truss study does not check buckling or joints.

[Run the study](docs/tutorial-pwdt-automation.html#hub-lese-mission) · [Compare saved cases](docs/tutorial-pwdt-automation.html#load-case-batches) · [See the eight-case check](releases/snapshots/3.10.3.json)

</details>

<details>
<summary><strong>From a blank project to 28 checked load cases</strong></summary>

**daji 3.10.2** · Start with a span, supports and four loads. A local model proposes
a truss. Workbench draws each design, sends the cases to two Rust Agents and
checks the saved results. Take over to edit it yourself.

[![Workbench showing the deformed five-joint truss after 28 solves](docs/assets/screenshots/workbench-blank-project-truss.png)](docs/tutorial-pwdt-automation.html#blank-project-truss)

**7 designs · 6 passed · 1,771.56 cm³** for the lightest passing design at fixed density.
The screenshot is from a pre-bump browser run with Qwen2.5 3B, not a cloud benchmark.
The drawing shows one load. The ranking uses all four.

[Run the truss study](docs/tutorial-pwdt-automation.html#blank-project-truss) · [Compare a cantilever](docs/tutorial-pwdt-automation.html#automatic-study) · [Inspect the saved job](docs/assets/screenshots/hub-study-saved-job.png)

</details>

<details>
<summary><strong>Take the automation with the project</strong></summary>

[![The Lese editor with one script attached to two saved models and the project](docs/assets/screenshots/workbench-project-lese.png)](docs/tutorial-pwdt-automation.html#project-scripts)

Keep a single source file in `Assets/Scripts/` and bind it to several models.
Renaming the file does not break those links. Opening a `.kyuubiki` project
does not run its scripts. Model credentials stay in Hub, outside the project.

[Attach a script](docs/tutorial-pwdt-automation.html#project-scripts) · [Resume a beam from a Lese checkpoint](docs/tutorial-pwdt-automation.html#beam-lese-authoring) · [Upgrade a copy of an older library](docs/data-lifecycle.html#sqlite-maintenance)

</details>

## How light can a 200 mm cantilever be?

**daji 3.10.0** · A model proposed four widths and four thicknesses. Workbench
paired them with two materials and sent **192 solves** to two local Rust Agents.
Each checked 96 cases. The solver, not the model, supplied the results.

[![A map of 32 sections: 20 pass nominal loads, 14 also pass adverse conditions. D12 has 0.048 micrometres of displacement margin.](docs/assets/beam-design-window.svg)](docs/assets/screenshots/beam-pilot-result.png)

**Six of the 20 nominal passes drop out** once dimensions, stiffness and load
vary. D12 was the lightest remaining section by upper mass (34.906 g). At
3.30 N its tip moved **0.999952 mm** against a 1 mm limit. That tiny margin is
a reason to check the design in the lab, not a manufacturing approval.

[See the Workbench run](docs/assets/screenshots/beam-pilot-result.png) · [Try the study](docs/tutorial-pwdt-automation.html#beam-pilot) · [Program the sweep in Rust](docs/tutorial-headless-rust.html#robust-workflow)

<details>
<summary><strong>Another example: one extra round, twice the stress</strong></summary>

A shared operator changed. At **100 N** and **150 N**, the old and new workflows
agree at the end. Start at **160 N** and they stop at different loads.

<picture>
  <source media="(max-width: 600px), (prefers-reduced-motion: reduce)" srcset="docs/assets/workflow-load-ramp-summary.svg">
  <img src="docs/assets/workflow-load-ramp.svg" alt="Workflow B passes at 100 and 150 N. At 160 N the final stress rises from 64 to 128 kPa and the upgrade is blocked.">
</picture>

*Workflow B · Two local Rust Agents · [10-second replay](docs/assets/workflow-load-ramp.svg) · [Static results](docs/assets/workflow-load-ramp-summary.svg)*

[Workbench report](docs/assets/screenshots/workbench-subgraph-gate.png) · [Acceptance rules](sdks/rust/fixtures/load-ramp.gate.json) · [Run the comparison](docs/tutorial-composite-workflow.html#portable-gate)

**Why did Workbench block the upgrade?** The original bar displaced **0.305 µm**,
just over the **0.300 µm** stop threshold. With the new cross-section and force,
it moved only **0.223 µm**. The next round took the final load from 320 to 640 N.
The stress doubled because the workflow took a different path, not because the
solver became less accurate.

| Inspect the proposed change | Check every load case |
| :--- | :--- |
| [![Workbench highlights a changed operator and a new node on the canvas](docs/assets/screenshots/workbench-subgraph-diff.png)](docs/assets/screenshots/workbench-subgraph-diff.png) | [![Workbench blocks the batch after comparing two workflows at three starting loads](docs/assets/screenshots/workbench-subgraph-gate.png)](docs/assets/screenshots/workbench-subgraph-gate.png) |
| [Compare subgraph versions](docs/tutorial-composite-workflow.html#subgraph-library) | [Review the migration](docs/tutorial-composite-workflow.html#subgraph-migration) |

<details>
<summary>Why did only two of the six comparisons pass?</summary>

The replay shows workflow B. Workflow C had a string instead of a numeric
scale in the original graph, so none of its three runs produced a baseline.
Workbench blocked those comparisons rather than assuming zero error.
Even a passing report still requires confirmation before changing the project.

The same [rules](sdks/rust/fixtures/load-ramp.gate.json) travel with an exported
suite. Use [Leselang](apps/frontend/examples/leselang/check-workflow-gate.lese)
in the editor or the [Rust runner](sdks/rust/examples/workflow_gate.rs) in CI.
The runner exits with `0` for a pass, `2` for a blocked batch and `1` if it
cannot establish a verdict. Only the listed quantities and cases are checked.

</details>

</details>

## Quick Start

**Try a workflow without running any services.** From the repository root with
Rust and Cargo installed, compile the [load ramp](sdks/rust/fixtures/load-ramp.iteration.json)
into an executable graph:

```sh
cargo run --locked --manifest-path sdks/rust/Cargo.toml --example workflow_iteration
```

Compare the 27 nodes and inputs in the printed JSON with the [expected request](sdks/rust/fixtures/load-ramp.workflow.json).
This builds the request; it does not submit a solve.

| I want to… | Start here |
| :--- | :--- |
| Model a structure | [First study](docs/tutorial-first-research.html) · [Compare load cases](docs/tutorial-first-research.html#load-cases) |
| Build a pipeline | [Connect operators](docs/tutorial-composite-workflow.html) · [Create a reusable subgraph](docs/tutorial-composite-workflow.html#subgraphs) |
| Drive the GUI | [Lese 0.5.2 for Hub, Workbench and Installer](docs/tutorial-pwdt-automation.html#leselang-compatibility) · [PWDT](docs/tutorial-pwdt-automation.html) |
| Run without a GUI | [Headless SDKs](docs/headless-sdks.md) · [Research agent guide](llms.txt) |
| Run locally | [Runtime modes](docs/book-ch04-runtime-modes.html) · `make help` then `make hot-local` with prerequisites installed |

Open [the HTML book](docs/book.html) locally after cloning, or browse the
[documentation index](docs/README.md#choose-a-path) on GitHub.

## Inside Workbench

| Deformation | Member stress |
| :--- | :--- |
| [![Bowstring truss with deck loads and the magnified deformed shape](docs/assets/screenshots/workbench-bowstring-bridge.png)](docs/assets/screenshots/workbench-bowstring-bridge.png) | [![A saved load case with axial stress drawn across the truss](docs/assets/screenshots/workbench-case-preview.png)](docs/assets/screenshots/workbench-case-preview.png) |
| [Compare side by side](docs/assets/screenshots/workbench-case-split.png) | [Find the largest difference](docs/assets/screenshots/workbench-case-difference.png) |

**Can you see a 0.065 mm bend in a 36 m bridge?** In the left model, each of
11 deck nodes carries 100 N downward. Workbench magnifies the displacement
**10,000×** in orange over the blue original geometry. Switch between saved
cases without overwriting the working loads.

### Research notebook

Explore a result, check the assumptions, or reproduce a study. The examples
below use simulations, not physical measurements.

<details>
<summary><strong>Compare three load cases without changing the working model</strong></summary>

In this separate two-member example, the local Rust solver computes peak
displacements of **10, 20 and 30 µm** for axial loads of +1, +2 and −3 kN.
Workbench keeps the working loads intact while you compare the saved cases.
Choose a row to preview its deformation or member stress. The viewport uses
one scale across cases, so switching loads preserves the visual comparison.
Use **Split** to compare two results, then **Difference B − A** to locate the
node or member with the largest change.

![Workbench comparing displacement and stress for three saved axial load cases in the left panel](docs/assets/screenshots/workbench-load-cases.png)

[Follow the walkthrough](docs/tutorial-first-research.html#load-cases) · [Automate the comparison with PWDT](apps/frontend/examples/pwdt/compare-load-cases.py)

</details>

<details>
<summary><strong>Can a thicker cantilever meet a 1 mm deflection target?</strong></summary>

Open the [six recorded Linux predictions](evidence/lab-cantilever/cantilever-cross-host-20261127/cantilever-linux-review.kyuubiki)
in the development Workbench under **History → Projects → Exchange → Results · Read-only**.
No new solve is needed. Select a cell to see its original job and signed displacement.
At 2 N, the 3 mm beam moves **−1.718 mm** and the 4 mm beam **−0.725 mm**.
Both agree with the analytical model; only the second meets this example's target.
These are nominal predictions, not measurements.

[Reproduce the six cases with the Rust SDK](docs/lab-first-pilot.html#sdk-review)

</details>

<details>
<summary><strong>Which input matters most when sizing a cantilever?</strong></summary>

Open **First study** in Hub or Workbench. The [thickness sweep](docs/lab-first-pilot.html#sweep)
compares two materials under three end loads. In this example, allowing for
thickness tolerance alone gives a lightest passing design of **3.5 mm** in material B.
With material and load variation included, the lightest passing design on the
refined grid is **3.675 mm**. Five of the 28 candidates pass both limits.

![Workbench sensitivity view showing the effects of thickness, modulus, density and load on displacement, stress and mass](docs/assets/screenshots/workbench-first-research-sensitivity.png)

The highlighted cells show the largest individual increase in each column.
The last row compares the combined result with the nominal design. These are
model predictions, not measurements. [Reopen the study offline](docs/lab-first-pilot.html#sensitivity)
in Workbench or with the Rust SDK.

</details>

<details>
<summary><strong>Is the beam bending, or is the clamp moving?</strong></summary>

In **First study**, screen the designs against manufacturing tolerances, then
[plan a two-probe experiment](docs/lab-first-pilot.html#plan-joint). Workbench
and the Rust SDK compare spans, sensor positions and loads before taking any
readings. Fit the first two loads and keep the third for an independent check.

![Workbench recommending three free spans, interior probe positions and load levels](docs/assets/screenshots/workbench-first-research-plan.png)

In the two simulated examples, changing the test layout narrowed the feasible
modulus ranges by about **44%** and **45%**. At ±1 µm, neither specimen rules out
the nominal modulus. These are simulated readings, not a lab qualification.

</details>

<details>
<summary><strong>Can I resume an interrupted experiment?</strong></summary>

In this simulated run, Workbench restores nine measurement sets with 44 of
180 budget units remaining. The first [baseline check](docs/lab-first-pilot.html#sequence-baseline)
flags a zero offset. After the operator resets the instrument and repeats
the check, the readings agree with the original setup and 28 units remain.
The next proposed load is 2.4 N, with measurements 40 mm from the clamp and at
the free end. The fields stay empty until the operator enters new readings.

![Workbench after step nine, showing the baseline check, remaining budget and proposed next measurement](docs/assets/screenshots/workbench-first-research-resume.png)

If the fixture has changed, [start a new batch](docs/lab-first-pilot.html#sequence-batches)
and keep the earlier observations without assuming the clamp behaves identically.

</details>

## Project Status

Source revision: **daji 3.10.6.c**. Packages and recorded installation: **3.10.6**. See the [release snapshot](releases/snapshots/3.10.6.json) and [version and evidence ledger](docs/current-line.md#version-and-evidence-ledger).

**Would the lightest beam still pass in 3D?** [Compare designs in Workbench](docs/tutorial-first-research.html#beam-design-sweep) or [replay the stepped-beam study](docs/tutorial-headless-rust.html#coupled-step). Of 26 shortlisted designs, 11 exceeded the 1 mm limit in at least one of the sampled 3D checks. The remaining 15 are candidates for further testing, not qualified parts.

![Offline comparison of the stepped-beam displacement margins across multiple meshes](docs/assets/screenshots/coupled-step-axes.png)

**Which Agent stopped?** Select a service in [Hub](docs/language-packs.md#projects-subgraphs-and-runtime-controls) to inspect its status without restarting it. The selection survives a refresh or a language change. An unavailable count is not reported as zero.

![Hub in Chinese: one of two local Agents is running, and the stopped Agent is selected](docs/assets/screenshots/hub-runtime-zh.png)

The desktop fixture above simulates two local Agents. [See the project library in German](docs/assets/screenshots/hub-library-recovery-de.png) or [read the changelog](CHANGELOG.md).

These results describe specific builds and examples. They do not establish
industrial certification, a public binary release or publication of the SDKs.

<details>
<summary>Installed builds, test coverage and open qualification work</summary>

On December 27, all three **daji 3.10.6** macOS arm64 apps passed
[installed startup checks](releases/usability-evidence/3.10.6/macos-installed-desktop-smoke-atomic.json).
The copied revision-4 library had the same 246 jobs and 246 results before
the new studies. The original 3.10.5 runtime and library are retained for rollback.

In a separate **two-sensor** study, the model wrote Lese in Hub. Installer
checked two Agents on one Mac. Workbench solved three sections (8, 6 and 4 mm²)
and focused the loaded joints in three views. The 4 mm² trial halved member
volume relative to the first. Its peak displacement was 0.07247 mm against
a 0.10 mm limit. [See the inputs, checks and limitations](reports/installed-optical-3106.md).

![Installed Workbench with two loaded nodes selected in the first three-dimensional stand trial](docs/assets/screenshots/optical-stand-native-3106.png)

**Previous 3.10.5 editor checks.**
In a separate Chromium session, the installed editor opened eight built-in
samples. The GUI, PWDT and Lese 0.5.1 agreed on the empty project catalog
in manual and embedded modes. These checks did not run a paid model or
submit a solve. [Million-node qualification is still open](releases/usability-evidence/3.10.4/benchmark-1m-diagnostic.json).
The sealed [Workbench lab RC1](docs/lab-workbench-rc1-card.html) is **3.8.4**
(build 3080401). Its lab qualification does not transfer to later builds. The development
[edited-panel mesh check](docs/lab-first-pilot.html#edited-panel) is a local
Agent test, not a physical measurement.

- **Engine and operators.** Checks cover arithmetic range, original equations
  and saved results. Independent physical comparisons and more installed
  platforms are still needed.
- **Recovery.** Kyuubiki saves job and runtime state together and rejects
  stale evidence. Process termination tests do not establish power-loss
  safety or recovery across multiple machines.
- **Agent connectivity.** Native TLS and token support are available in the
  Rust SDK and Workbench. Multi-host Mesh failures and parity across SDKs
  still need testing.
- **Workspace store and PWDT.** Projects can select recipes by source and
  version. Production accounts and publishing still need end-to-end tests.
- **Model configuration.** The native gateway supports model discovery,
  memory-only credentials and plan review. Assistant features and translations
  are not yet consistent across all interfaces and languages.

The model gateway has a bounded real OpenAI smoke check; this verifies connectivity
and the plan contract, not scientific correctness or autonomous execution. Read
the [model connection guide](docs/book-ch07-trust-and-safety.html#model-api-connection)
and [store integration contract](docs/operator-store-integration.html).

## Capability Posture

The current tree exposes broad, unevenly mature simulation coverage:

- structural mechanics across springs, trusses, beams, frames, plane elements,
  solids, contact, nonlinear, and cohesive-interface paths
- thermal and thermo-mechanical studies
- electrostatic and magnetostatic studies
- acoustic, modal, transport, simplified flow, and coupled workflows
- material screening and reproducible automated research prototypes
- serial/parallel composite operator flows and distributed execution modes
- retained 500k and 1M benchmark matrices for selected runtime/solver paths

Visibility is not the same as industrial qualification. Exact maturity and
evidence depth are tracked in the module-function-evidence coverage tensor and
the reliability documents:

- [Physics coverage map](docs/physics-coverage-map.md)
- [Operator reliability](docs/operator-reliability.md)
- [Accuracy plan](docs/accuracy-plan.md)
- [Weakness roadmap](docs/weakness-roadmap.md)
- [Testing and CI](docs/testing-and-ci.md)

The remaining Daji readiness work is dominated by external numerical
correlation, packaged cross-platform GUI/update journeys, deeper distributed
failure testing, and end-to-end usability evidence. Current passing smoke or
benchmark evidence must not be presented as broader certification.

</details>

## Documentation

[Current Daji line](docs/current-line.md) · [Current architecture map](docs/current-architecture-map.md) · [Testing and CI](docs/testing-and-ci.md) · [Operations](docs/operations.md) · [Contributing](CONTRIBUTING.md)

<details>
<summary>How Hub, Workbench, Installer, Orchestra and Agents fit together</summary>

## System Shape

Kyuubiki is a set of cooperating products and runtimes, not one monolithic
desktop process.

| Surface | Responsibility |
| --- | --- |
| `Hub` | System entrypoint, workload posture, project launch, and documentation |
| `Workbench` | Modeling, operator workflows, studies, visualization, and result review |
| `Installer` | Install, repair, update, integrity, cleanup, credentials, and remote deployment |
| `Orchestra` | Elixir control plane for scheduling, persistence, results, and coordination |
| `Agent` | Rust data-plane process with one local execution engine instance |
| `Engine + Solver` | Language-neutral task execution, FEM kernels, and operator hosting |

The GUI, control plane, and runtime data plane are deliberately decoupled.
Workbench can use an Orchestra, address an explicit direct-mesh path, or remain
a client of local runtime services. An Agent is either unbound, bound to one
Orchestra, or in an explicit offline peer-mesh mode; it must not accept
simultaneous authority from multiple Orchestras.

Operators are logically centralized at the owning catalog. Agents fetch the
packages required by assigned work instead of carrying a permanent copy of the
entire operator library.

- [Application and runtime boundaries](docs/app-runtime-boundaries.md)
- [Agent and Orchestra boundary](docs/agent-orchestrator-boundary.md)
- [Agent control authority](docs/agent-control-authority.md)
- [Architecture red lines](docs/architecture-red-lines.md)

## Contract Model

Cross-layer behavior is expressed through versioned contracts rather than GUI
implementation details or language-specific objects.

- `.kyuubiki` is the editable project and workflow bundle.
- `.kcore` is the path-independent frozen research/simulation exchange format.
- TaskIR is the language-neutral executable task representation admitted by
  Agents and Engines.
- Workflow graphs and workflow datasets carry typed values across operators.
- Operator packages expose manifests, capability declarations, integrity data,
  and reliability evidence.
- JSON schemas under `schemas/` are shared by desktop shells, Orchestra,
  Agents, SDKs, stores, and verification tooling.

Read the contract path:

- [Workflow graph](docs/workflow-graph.md)
- [Workflow dataset](docs/workflow-dataset.md)
- [KCore exchange format](docs/kcore-exchange-format.html)
- [Operator TaskIR digest](docs/operator-task-ir-digest.md)
- [Protocols](docs/protocols.md)

</details>

<details>
<summary>Choose an SDK, write an operator or automate the GUI</summary>

## Automation And Extension Surfaces

Kyuubiki keeps three similarly named surfaces separate:

- **Headless SDKs** are Rust, Python, and Elixir clients for controlling the
  same backend capabilities without a GUI.
- **Worker / Operator SDK** is the Rust-only extension surface for implementing
  executable operators that run inside the data plane.
- **PWDT** (Python in WebAssembly) and **Leselang** drive the product GUI.
  The Python Headless SDK controls the backend independently of that GUI.

This separation lets research systems and AI agents build their own control
loops without turning frontend code into runtime authority.

See:

- [Headless SDKs](docs/headless-sdks.md)
- [Operator SDK](docs/operator-sdk.md)
- [Model collaboration SDK](docs/model-collaboration-sdk.html)
- [UI automation contract](docs/ui-automation-contract.html)

</details>

<details>
<summary>Deployment, security and further reading</summary>

- [Kyuubiki book](docs/book.html)
- [Daji 3.0.0 release notes](docs/daji-3.0.0.md)
- [Task-first documentation index](docs/README.md#choose-a-path)
- [Navigation matrix](docs/navigation-matrix.html)
- [Minimal industrial closure](docs/minimal-industrial-closure.md)
- [Commercial readiness](docs/commercial-readiness-2.0.md)

Useful job-oriented entrypoints:

- Research: [Automated material research example](docs/automated-material-research-example.md)
- Operations: [Operations](docs/operations.md)
- Security: [Security](docs/security.md)
- Deployment: [Packaging and deployment](docs/packaging-and-deployment.md)
- Remote nodes: [Installer remote control](docs/installer-remote-control.md)
- Localization: [Language packs](docs/language-packs.md)

## Deployment Safety

Local development defaults are intentionally lightweight, but cloud and
distributed deployments must use explicit configuration and untracked secret
storage. Never commit real database URLs, SSH credentials, tokens, private
keys, certificates, or server-local deployment files.

The Installer owns lifecycle visibility: installation roots, downloads,
immutable component versions, activation, rollback, cleanup, and residue rules
must remain inspectable rather than becoming hidden host state.

</details>

<details>
<summary>Repository layout, development commands and contribution checks</summary>

## Repository Map

- `apps/`: browser Workbench, Orchestra, and the three Tauri desktop shells
- `workers/`: Rust protocol, Agent, Engine, Solver, Installer, and benchmark crates
- `sdks/`: official Rust, Python, and Elixir Headless SDKs
- `schemas/`: shared workflow, task, material, package, and evidence contracts
- `config/`: architecture topology, coverage tensor, policies, and capabilities
- `deploy/`: portable deployment, update, Agent, and integrity descriptors
- `language-packs/`: local-first product translation packs
- `releases/`: retained release and qualification evidence
- `reports/`: dated source investigations and validation reports with scoped claims
- `tests/`: cross-module integration and contract checks
- `docs/`: source-of-truth architecture, operations, and research documentation
- `make/` and `scripts/`: native-first development and verification entrypoints

Generated run output belongs under ignored `tmp/`, `runs/`, `results/`, or
`dist/` paths. Keep scoped source reports under `reports/` and release/installed
acceptance under `releases/`; neither belongs loose at the repository root.

### Development commands

Other explicit runtime postures are available when their dependencies are
configured:

```sh
make hot-cloud
make hot-distributed
```

Run architecture and repository gates. The architecture lane includes compiled,
live-service and dependency-audit checks; it is not a documentation-only smoke:

```sh
make architecture-check
make check-version-line
make check-doc-inventory
make check-doc-book
```

Run focused validation:

```sh
make test-rust
make test-web
make test-frontend
make test-sdk
make test-integration
```

The full verification surface is intentionally larger:

```sh
make verify
```

## Repository Rules

- Keep source files at or below `800` lines.
- Keep documentation files at or below `2000` lines.
- Prefer native Rust operational tooling over new shell or non-UI Node scripts.
- Keep JavaScript and TypeScript inside UI/runtime-web boundaries.
- Keep GUI, SDK, and runtime semantics aligned through shared contracts.
- Keep generated output out of the repository root and out of Git history.
- Keep all tracked paths repository-relative and all real credentials untracked.

Before handing off a substantial change, run:

```sh
make audit-project-organization
make check-version-line
make check-doc-inventory
make audit-dependencies
git diff --check
```

</details>

---

Kyuubiki is developed by Team Silvortex and distributed under the terms in
[LICENSE](LICENSE).
