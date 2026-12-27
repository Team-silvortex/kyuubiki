# Optical supports on the installed Mac apps

2026-12-27 · daji 3.10.6 · macOS arm64 · synthetic linear-elastic trusses

**What changed the answer?** At 120 N the least-volume passing two-bar design
was trial 6. At 120.12 N it was trial 2. Reading the displacement rounded to
two decimals would hide two failures. The model picked the same designs as an
independent two-bar calculation.

[Installed startup records](../releases/usability-evidence/3.10.6/macos-installed-desktop-smoke-atomic.json)
and [version snapshot](../releases/snapshots/3.10.6.json) identify the local
builds. This is not a public release or laboratory validation.

## What actually ran

The operator submitted a natural-language brief in the installed Hub, reviewed
a blank-project plan and approved model-authored Lese once **per study**. No
program, reference answer or automatic template fallback was provided. The
provider connection was OpenAI Chat Completions, model ID `gpt-6.3-astra`.
Installer checked the pool. Workbench applied the actions and read back the
jobs. Two local Rust Agents alternated on **one Mac**. This does not show two
physical machines or parallel execution of dependent steps.

| Project | Task | API calls | Model time | Input / output tokens | Solves | Pick |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| `dabf14935ca4da3b` | Two sensors | 5 | 26.770 s | 12,724 / 1,560 | 3 | 3 |
| `f0d61d00dd928b62` | Two bars, 120.12 N | 8 | 37.887 s | 23,089 / 2,050 | 6 | 2 |
| `438918df916f24ad` | Two bars, 120 N | 8 | 39.294 s | 23,041 / 2,080 | 6 | 6 |

Times sum the exported per-request durations, not wall time. These are three
completed studies, not all development attempts. An earlier `gpt-4.1` attempt
returned two HTTP 200 responses but emitted a trailing token rejected by the
Lese parser (LSE1006). It solved zero jobs. Improved guidance is not evidence
of a successful rerun on that model.

The first study used the [initial 3.10.6 build](../releases/usability-evidence/3.10.6/macos-installed-desktop-smoke.json)
(Hub executable SHA-256 prefix `dbe4331633`). The two controlled runs used
the startup-receipt fix (`d728262413`). UI work after a recording is not
credited to the recorded binary.

## Design from a brief

> Design a light 3D aluminium truss for two optical sensors. Four fixed feet at (±150, ±90, 0) mm, two free heads at (±70, 0, 185) mm. Apply (10, 0, −120) N to each head. E = 69 GPa. Choose the members and a uniform area from 4 to 20 mm². Max displacement ≤ 0.10 mm. Max axial stress ≤ 35 MPa. Try three areas, revising from solved results. Show the loaded nodes and a different 3D view after each solve. Select the lightest passing trial. Ignore gravity and buckling.

The model chose seven bars and three areas. Numbering feet in increasing X
then Y, followed by the heads in increasing X, the connections were 0–4, 1–4,
2–4, 2–5, 3–5, 1–5 and 4–5. The view receipts recorded selection of the
loaded nodes, the camera preset below and focus, in that order.

| Area (mm²) | View | Peak displacement (mm) | Peak stress (MPa) | Volume (mm³) | Job |
| ---: | --- | ---: | ---: | ---: | --- |
| 8 | Isometric | 0.03623451 | 8.948814 | 13002.891 | `aaaa1a6a0fd9ee7e` |
| 6 | Top | 0.04831268 | 11.931751 | 9752.169 | `38bd4f002e81b9e4` |
| 4 | Front | 0.07246902 | 17.897627 | 6501.446 | `44b780acb5d66625` |

Trial 3 used half the bar volume of trial 1. This is a comparison of the
three trials for that topology, not a global optimum.

![Installed Workbench showing both loaded heads](../docs/assets/screenshots/optical-stand-native-3106.png)

## Two loads, six fixed designs

This deliberately repeats the [earlier optical example](../docs/tutorial-first-research.html#optical-support)
with **specified dimensions**, not free design. The two independent runs are
shown in increasing load order, not recording order. Both have fixed feet at
(0, 0, 0) and (0, −H, 0) mm, with one bar from each foot to (320, 0, 0) mm.
The tip is fixed only in Z, with a load in negative Y. E = 69 GPa. Minimize
bar volume subject to peak displacement ≤ 0.45 mm and absolute axial stress
≤ 50 MPa. Alternate top and isometric views. Ask for close decisions to use
unrounded results. The following table is rounded **after** classification.

| Trial | H (mm) | Areas (mm²) | Volume (mm³) | 120 N (mm) | 120.12 N (mm) | Jobs in load order |
| ---: | ---: | --- | ---: | --- | --- | --- |
| 1 | 190 | 10 / 10 | 6921.559 | 0.416848547 pass | 0.417265395 pass | `7ca384ce13f4f148` / `c29a963db6eab80c` |
| 2 | 190 | 10 / 9 | 6549.403 | 0.443775736 pass | 0.444219512 pass | `cdaa6642ea9caf04` / `fe24a5d6e44ba29b` |
| 3 | 190 | 9 / 9 | 6229.403 | 0.463165052 over | 0.463628217 over | `98897cda90e97158` / `01659e8bfcfdb6a9` |
| 4 | 190 | 9 / 10 | 6601.559 | 0.436325334 pass | 0.436761659 pass | `133ad42b753a0000` / `b33dec35bbcb93b3` |
| 5 | 188.25 | 10 / 9 | 6541.389 | 0.449912276 pass | 0.450362188 over | `d6538f70df444006` / `34dff3c77e84611b` |
| 6 | 188.226 | 10 / 9 | 6541.280 | 0.449997649 pass | 0.450447647 over | `5843875eec9c05f1` / `be2342e40ae67dce` |

For an independent check, use consistent SI units. Write L for the reach,
D = sqrt(L² + H²) for the diagonal length, P for the positive load magnitude,
and A and B for the two areas. Joint equilibrium gives axial forces +PL/H
and −PD/H. The signed tip displacements follow from axial extension:
ux = PL²/(EAH), uy = −P(L³/A + D³/B)/(EH²). Compare hypot(ux, uy) and
max(PL/(HA), PD/(HB)) to the limits. The maximum absolute difference across
12 peak displacements was below 3 × 10⁻¹⁶ mm. Both trials 5 and 6 crossed the
limit. Trial 6's original 2.35 nm margin is **numerical**, not a claim about
manufacturing or measurement precision.

![The installed editor returned to the second trial after six solves at 120.12 N](../docs/assets/screenshots/optical-limit-native-3106.png)

## Taking control

In a separate blank project (`8f09a1986a556508`), the model built a two-tier
camera calibration stand: a free point at (0, 0, 360) mm, a free ring at
(±110, ±80, 180) mm and four fixed feet at (±180, ±130, 0) mm. The model
chose 16 bars with the requested initial area of 8 mm² and E = 69 GPa.
An operator test driver used the real Pause and Take over controls **after the
first solve**. The operator, not the model, then edited the top load, saved
a new version and ran it. Hub showed three model calls (18.56 s) and one
checked automatic job. The planned optimization was interrupted, not completed.

| Control | Load Z (N) | Displacement (mm) | Peak stress (MPa) | Energy (mJ) | Version | Job |
| --- | ---: | ---: | ---: | ---: | --- | --- |
| Model | −100 | 0.02749665 | 3.938193 | 1.374833 | `c72ba7a05eb3a938` | `64e916f1cdd89777` |
| Operator | −200 | 0.05499331 | 7.876385 | 5.499331 | `a0eeb58c2a085bb7` | `4c418e49c0f560a0` |

The project bundle had one model, two versions, two jobs and two results,
with the operator's version active. The only physical change was load Z at
node 0. Doubling the load doubled displacement and stress and quadrupled
energy. The SDK readback is **not** a completed Hub study export. An early
edit exposed a sign-entry error: typing a partial minus could write zero.
The operator corrected the sign by pasting the complete value **before**
saving. This take alone does not verify a fix for sequential typing.

## Retest after the signed-entry repair

The runtime was replaced while idle. The installed 3.10.6 program manifest
matched the new package (SHA-256 prefix `434fc71356bc`). The SQLite file's
digest was unchanged across that offline switch. The first camera project's
two jobs and active manual version still matched after restart. No second
migration was run. The desktop executables did not change for this retest.

**A stopped attempt is not a solve.** In the first retry the Installer displayed
two Agents but Hub reported that the view was not confirmed. The session
reported no project and zero checked jobs after two model calls (16.46 s).
The view check requires the service page to remain focused through the
receipt. The recording does not establish which condition failed. After
checking the stopped state and an idle queue we made a separate approved
attempt without inspecting Workbench during that window. No guard was
disabled, and the successful attempt does not prove this race is resolved.

**The final filmed run** (`c339626147877e39`) used the same blank-project
brief, not the old model or project. It asked for four trials, starting at
8 mm² and comparing uniform areas in the range 3–12 mm². Limits were
0.20 mm travel and 40 MPa axial stress. Hub reported four calls, 26.00 s,
9,889 input and 1,723 output tokens. When the pause actually took effect,
**two** trials had finished. The UI test driver took over at trial 2 rather
than claiming the first trial was still active. The other planned trials
did not run.

| Source | Area (mm²) | Load Z (N) | Tip Z (µm) | Peak stress (MPa) | Energy (mJ) | Version | Job |
| --- | ---: | ---: | ---: | ---: | ---: | --- | --- |
| Model 1 | 8 | −100 | −27.49665 | 3.938193 | 1.374833 | `e14cb13ec95f5a42` | `1240073c2fe5c54d` |
| Model 2 | 6 | −100 | −36.66221 | 5.250923 | 1.833110 | `860eaf76e2cab7ba` | `0fe2b81f23cadaa1` |
| Operator | 6 | −200 | −73.32441 | 10.501847 | 7.332441 | `86afc776c20a0a28` | `ba08a39c63c0f556` |

The operator entered a minus and tabbed away. The original −100 N and result
remained. Typing minus, 2, 0, 0 one key at a time preserved the direction,
and a valid change cleared the stale result. Save created version 2 of the
second model. Escape closed the save panel and returned focus to its trigger.
Run Study submitted one job. The inspected node remained n0 in the front,
right, top and isometric views.

![The installed Workbench after typing the negative load, saving and solving](../docs/assets/screenshots/camera-handover-native-3106.png)

The Python SDK read the three jobs, versions, results and project bundle.
There were two models, three versions, three jobs and three results. A
second read after the view changes matched; the active version was the operator's. The connections were unchanged. Reducing
the uniform area by 25% reduced volume from 29,767.84 to 22,325.88 mm³.
The last edit changed only the load, not the geometry or section.
Independent assembly gave +100, +100 and +200 N total reaction along Z;
the largest free-DOF residual was below 5 × 10⁻¹⁴ N. The last edit doubled
the displacement and stress and quadrupled the energy.

The edited demonstrations use four projects: the two-sensor stand, the two
threshold runs and this final camera run. Their totals are 25 model calls
and 18 solves (17 automated, one after takeover). They exclude the earlier
camera run and the stopped attempts. The camera study was recorded in
segments: capture stopped early in the first segment and during the view
check. The saved segments decoded successfully. Neither a single continuous
take nor an unattended completion of the interrupted optimization is claimed.

## Independent checks and limits

For the three completed studies the operator exported HTML from Hub.
A separate Python SDK client read each job, saved version and result (45
GETs). It checked IDs, physical inputs, per-node readings and peak metrics
against the export. A separate [stiffness assembly and equilibrium check](../tests/integration/hub-harness-spatial-audit.shared.mjs)
checked the spatial solutions. The HTMLs were reopened offline with scripting
disabled at 320, 390, 768, 1080 and 1600 px. The takeover case additionally
checked the project bundle and both saved inputs. No browser fixture is counted
as a real provider request.

| Export, identified by project | SHA-256 of the original local HTML |
| --- | --- |
| `dabf14935ca4da3b` | `3f78cceaee3348651a27168a1323688b3602f7b8bd586f516e8dfa8050da40fd` |
| `f0d61d00dd928b62` | `db2f6bd9753f8a650cae0035e3c52ba21afcc172bf066b0ebf144727f877eafa` |
| `438918df916f24ad` | `156f868014e47ede96fbba3599d2914138219e08161d75a64157d62eee9b8417` |

The original exports and recordings are local artifacts. Recordings are
abridged and captioned; tables are editorial summaries, not app windows.
For deliberately delayed replies, parser failures and restart coverage, see
the [separate isolated tests](workbench-optical-handoff-20261227.md). Neither
a camera transition nor an API success proves a solved job. These synthetic
cases do not validate joints, buckling, self-weight, manufacturing,
measurement accuracy or an actual structure.
