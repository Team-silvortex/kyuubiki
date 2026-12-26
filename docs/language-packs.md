# Language Packs

Language packs let `daji 3.x` grow beyond the built-in `en`, `zh`, `ja`,
and `es` copy sets without hard-wiring every future language into the repo first.

This is intentionally a local-first workflow today:

- download a template from `System -> Config -> Language packs`
- edit a JSON pack locally
- import it into the current browser workspace
- let the imported override tree patch the built-in copy dictionary

The same surface is also the planned home for future remote language-pack
delivery.

## UI module contract

Run `make check-ui-localization` with the frontend test dependencies installed.
The same tests run in the frontend coverage CI job. They use the actual copy
resolvers, local catalog and pack mirrors without connecting to any service.
The native `make check-language-packs` gate still validates the distributable
packs independently of the UI test environment.

1. Register a feature's dictionary in [ui-copy-modules.json](../config/localization/ui-copy-modules.json).
   A normal entry names an exported function taking a locale and returning
   labels. Register additional resolvers separately. The inventory checks
   `copy.ts`, `*-copy.ts` and the corresponding JS/JSX/TSX filenames in
   the Workbench frontend and three desktop UI trees. For dictionaries
   composed by a registered resolver, record the owner in `composedSources`.
2. Supply English labels and translations for the other built-ins and shipped
   locales. For example, Workbench's `workflowSubgraph` namespace is read from
   the selected pack, not from a new global locale bundle. The canvas opener
   and editor receive the same labels. Keep identifiers out of translated text
   and preserve interpolation tokens such as `{count}`.
3. When changing source packs, run `make build-workbench-language-pack-catalog
   sync-desktop-shared` and update the official catalog revision for a new
   shipment. Check the affected panels in the browser as well as the test.
4. Read `tmp/ui-localization/summary.json` for counts by module and language
   and the exact changed coordinates. [The review list](../config/localization/ui-copy-review.json)
   groups keys with the same affected locales. `inherits-en` and `inherits-zh`
   identify missing overrides for explicitly probed fallback layers. `english`
   means the resolved value matches English after normalization; it can be
   a shared term, a copied string, or fallback inside a feature resolver.
   Review new differences before retiring resolved entries. The test writes
   `candidate.json` under the same ignored directory, never over the tracked
   list. Do not approve new untranslated text just to make tests pass.

An empty label or changed substitution fails independently of the review
list. Replacing one missing translation with another fails even if totals
stay constant. This measures registered dictionary outputs, **not** language
quality, hard-coded JSX, backend diagnostics, layout, or installed WebView
behavior. It counts individual array elements and built-ins, so its totals
are not comparable to the two-file Workbench report below.

### Projects, subgraphs and runtime controls

Three focused checks require explicit translations in all 30 extension packs,
in addition to exercising the four built-ins. A successful lookup through an
English fallback is not enough.

- **Workbench:** the 235 `workflowSubgraph` labels cover the editor, library,
  version comparison, migration, trial and acceptance gate. Each extension
  ships 16 entry labels in its root and 219 in `workflow-subgraph.json`.
  The files share a revision and must not duplicate keys. The
  [browser scenario](../tests/integration/workbench-subgraph-localization.shared.mjs)
  switches the live editor through PWDT with an unfinished gate draft. A
  language change must not submit a graph or change the saved asset.
- **Hub:** the 107 labels cover the project library, workflow catalog,
  bundle creation entry and handoffs. Search accepts localized domain and
  family labels as well as the stored identifiers. The
  [browser scenario](../tests/integration/hub-library-localization.shared.mjs)
  switches languages during a pending Workbench request, cancels and retries
  the Installer check, then requires an explicit resume for the same project.
  It also checks project buttons and user overrides across all extension packs.
  A failed import or refresh leaves readable local rows available, with a
  warning. The [Leselang lookup scenario](../tests/integration/hub-leselang-lookup.shared.mjs)
  checks that automation still observes `load_failed`, never `not_found`
  from an incomplete catalog. Cancelling a connection preserves the previous
  state. A damaged local index is not treated as a usable snapshot.
- **Hub operations:** the [runtime scenario](../tests/integration/hub-runtime-localization.shared.mjs)
  switches through all 34 languages with a Mesh Agent selected and a panel
  collapsed. It checks the Runtime, Deploy, Observe and Tools controls, including
  right-to-left layouts. Switching languages must not change the selected
  device, clear a failed action or translate a native diagnostic.

![German Hub library filtered by Balken, with a local beam project and the option to check services in Installer](assets/screenshots/hub-library-recovery-de.png)

In this Chromium example, searching for `Balken` matches the translated
family without changing the project ID `beam-06`. The desktop fixture simulates
an unavailable catalog. The blue action offers a service check, not an automatic
restart or a second attempt to open Workbench.

![Chinese Hub runtime panel showing one of two local Agents running and the stopped Agent selected](assets/screenshots/hub-runtime-zh.png)

In this simulated desktop session, **Runtime > Local runtime** shows one of two
Agents running. Select the stopped Agent to inspect its details. **Refresh**
reads status without starting a service. Missing or contradictory counts show
as unknown, not zero. If the control plane is unavailable, the local status
remains visible but stale remote counts disappear.

After compiling the UI, run the scenarios from the repository root:

```sh
node --test tests/integration/desktop-shell-regression.test.mjs
node --test tests/integration/desktop-gui-content-density.test.mjs
node --test tests/integration/workbench-ui-workflow-invocation.test.mjs
# With KYUUBIKI_LESELANG_ROOT set to a clean build of config/leselang-test-lock.json:
node --test tests/integration/hub-leselang-navigation.test.mjs
node --test tests/integration/installer-leselang-navigation.test.mjs
```

These browser checks run in Chromium with simulated desktop calls. They do not
test native process startup, a live solver or OS-specific font rendering.
For the three-app Lese 0.5.1 suite, follow the [host and solver setup](tutorial-pwdt-automation.html#leselang-compatibility)
and run `make test-integration-leselang`. Unlike the individual shell tests,
this target fails if the host checkout or native load-case solver is missing.
With Web test dependencies installed, use `make test-integration-leselang-live`
to add three isolated checks against real Agents. Neither target qualifies native
desktop typography.

## Shipped support packs

The repo now keeps distributable support packs under
[`language-packs`](../language-packs/). In the current `daji 3.x` line, the shipped
catalog covers 30 mainstream translated core locales for both Workbench and Hub,
for 60 shipped pack envelopes total:

- target contract:
  [`config/localization/mainstream-language-pack-locales.json`](../config/localization/mainstream-language-pack-locales.json)
- surface posture:
  [`config/localization/surface-posture.json`](../config/localization/surface-posture.json)
- catalog: [`language-packs/catalog.json`](../language-packs/catalog.json)
- Workbench packs: `ar`, `bn`, `cs`, `da`, `de`, `el`, `fa`, `fi`, `fr`,
  `he`, `hi`, `id`, `it`, `ko`, `ms`, `nl`, `no`, `pl`, `pt-BR`, `ro`, `ru`,
  `sv`, `sw`, `ta`, `th`, `tr`, `uk`, `ur`, `vi`, `zh-TW`
- Hub packs: the same 30 locale tags, packaged as separate Hub override
  envelopes

Installer does not yet ship a separate 30-pack Installer catalog. Instead, the
Installer shell reuses the Hub support packs through its own adapter and keeps
Installer-only copy, such as the restricted Pwdt diagnostics status, in a local
30-locale mapping. That makes Installer language switching usable now without
pretending the Installer has a fully independent localization surface.
The machine-readable surface posture lives in
`config/localization/surface-posture.json` so future store, installer, or
release tooling can tell the difference between a shipped pack surface and an
adapter surface.

These files are release-line assets rather than built-in copy branches. Import
them from the existing local language-pack panels today; future download-source
flows can consume the same catalog and pack envelopes.

Pack availability is not full translation coverage. The 30 non-built-in packs
are available locally, but older payloads still contain untranslated English,
including English padded with invisible characters. The primary Workbench
navigation, project actions and rendering controls have local
overrides, but their key coverage does not certify language correctness;
Hub project-package operations and Installer shell navigation and
actions are covered separately. Deeper panels, explanatory text, runtime errors
and some built-in Spanish copy still need translation.

The September 2026 wrong-language audit found Swedish prose copied into
non-Swedish Workbench extension fragments. The four `extended-01` through
`extended-04` fragments are corrected for `ar`, `bn`, `cs`, `da`, `el`, `fa`,
`fi`, `he`, `hi`, `id`, `ms`, `no`, `ro`, and `sw`. Each locale covers 378 leaf
strings, including validation errors, solver diagnostics, modeling tools and
keyboard help. The last five locales (`ar`, `bn`, `fa`, `he`, `hi`) were corrected
on September 20. This closes the identified cross-language contamination batch,
not all translation work across the product. Feature-specific panels outside
these fragments need their own review, and linguistic quality still benefits
from native-speaker review.

Native macOS verification also exposed a separate base-pack defect: Arabic
assistant and audit text padded with invisible characters, plus Arabic and
Persian presentation-form text stored in visual order, sometimes truncated.
The September 20 follow-up retranslates 170 Arabic and 479 Persian root strings
from the English source, rather than reversing or normalizing damaged text.
It also corrects engineering mistranslations of springs, beams, planar elements,
control planes, runtime names, and execution receipts. Both 630-leaf root packs
now pass checks for target-language script, logical Unicode, placeholders, and
generated-payload parity. Protocol paths, header names, Rust, Elixir and axis
identifiers remain intact. This closes those specific base-pack defects, not
full-product language review or bidirectional-layout certification.

The locale regression checks source fragments and generated dictionaries,
interpolation tokens, units, shortcut arrays, stale official-pack refresh,
and browser language-switch isolation. It rejects characteristic Swedish
phrases and copied Swedish sentences while allowing genuine shared technical
terms, numbers and Scandinavian spellings. Arabic, Persian, Hebrew, Hindi and
Bengali fragments additionally require the corresponding writing system on every
non-neutral label, with explicit exceptions for file formats and percentages.
The corrected fragments reject invisible padding, and the Arabic and Persian
fragments reject presentation forms; intentional Persian joining controls remain
valid. This is a targeted contamination regression, not a general-purpose
language detector or a full-product quality score.
Browser coverage also switches the actual language selector and opens and closes
the Arabic and Persian assistant before and after reload, starting from the
previous official pack revision. It checks
localized accessible labels, unchanged stored pack snapshots, return to English,
and absence of model writes from these display-only interactions.
Native macOS checks also exercise language changes through `ky.configure(...)`
in PWDT and verify both assistant panels.

PWDT has a separate feature-copy surface, outside the root language-pack
overrides. The September 20 follow-up adds complete Arabic and Persian panel
copy and replaces the Spanish panel's remaining English prose. Each language
has 148 panel entries, 8 frontend DSL entries and 19 catalog-control entries.
These cover runtime status, Python editing and execution, recording, timeline
inspection, snapshot comparison, presets and sensitive-field warnings. Recipe
and snippet captions are distinct. Product names, JSON, SDK, Python, action IDs
and payload field names are not translated. Locale dictionaries remain in the
existing System feature bundle; this is not selected-locale-only loading for
PWDT. Catalog, inspection and SDK-bridge panels retain their lazy mounting, and
opening the editor does not initialize Pyodide.

The PWDT copy contract tests check complete keys, target writing systems,
interpolation parameters, logical Unicode and region-tag normalization. Browser
tests switch between English and each corrected locale during a held execution,
checking localized status, unchanged Python/DSL drafts and raw output, retained
recording state, localized invalid-parameter feedback and persistence after
reload. The Python editor stays left-to-right for code in RTL locales. The
runtime adapter in these tests validates GUI dispatch and state retention, not
Python/WASM computation. Installed macOS WebView checks additionally execute
real Pyodide `ky.configure(...)` calls for Arabic, Persian and Spanish, verify
embedded/expanded controls, and restore Chinese and the original Python draft
without creating solver jobs. These checks do not certify all 30 locales or all PWDT
surfaces: SDK-bridge copy, generated action summaries, diagnostic details and
other languages still need separate translation review.

Installer retains the Hub pack availability adapter, but no longer borrows
unrelated Hub captions for actions such as checking services or initializing a
workspace. Its own shell translations are local modules under
`apps/installer-gui/ui/installer-shell-locales/`; only the selected locale is
imported. They do not require a model, Ollama, or network translation.

The Installer setup, guidance and service controls share an explicit 125-key copy contract
across all 34 selectable languages (the four built-ins plus 30 on-demand
locales). It covers step instructions, deployment descriptions, welcome and
post-setup guidance, build modes, discovery options, storage and security fields,
advanced Orchestra lease settings, release controls, service cards and log-toolbar captions.
Profile selection and service start/restart/stop results, empty-log hints,
log-load receipts, live-stream attachment and polling fallback messages are
also translated. These messages resolve the current language when produced;
switching languages does not replay a service action or restart a log stream.
Translations change captions and hints only, not paths, token
values, option values, or backend action identifiers. Configured credentials
keep a localized "leave blank to retain the current value" hint, including
after reloading the environment.

Installer smoke tests check the actual per-locale dictionaries before fallback;
the desktop browser regression switches through all 34 languages and checks
rendered form and guidance copy, retained edits, configured-secret hints, and
lazy loading. Release targets, build choices and log-service identifiers retain
their values when their captions change. The default post-setup hint is
translated only until a real completion result is available; subsequent
language changes preserve that result and the runtime logs.
The service-action browser matrix executes six mock service operations in each
of the 34 languages (204 calls), asserting both localized results and unchanged
native action/mode payloads. Guided profile starts are also checked in Chinese,
German and Arabic. Log controller tests cover all locales, raw-log preservation,
stream-to-polling fallback, and listener/timer cleanup. A polling fallback is
reported as polling, never as a successful live connection; failure of the
initial read releases an already-started native stream before polling.
Guidance and service-card layout checks exercise Chinese, German, Arabic and Tamil at
1180px and 390px widths. Narrow windows use shrinkable single-column cards
instead of retaining fixed minimum widths that clip translated content.
This is not full Installer coverage: service-status diagnostics, remote/update details,
regression-gate explanations, and backend diagnostic output still have
untranslated text.

An older catalog-installed Workbench pack no longer masks a newer shipped
translation revision. This refresh happens in memory and leaves the stored
snapshot untouched. Imported, newer, or unknown-revision packs retain priority;
file imports cannot mark themselves as automatic catalog installations.

Workbench also mirrors the catalog metadata in its System page so operators can
install the shipped support packs from the built-in catalog even before remote
download sources are wired.

Validate the shipped pack set with:

```sh
make check-language-packs
```

Direct callers use `./scripts/kyuubiki validate-language-packs`. The Make target
uses the same native release gate. The native path also verifies the 30-locale
Workbench catalog, translated payload, and selector projections directly from
their TypeScript sources; it does not launch Node. Frontend behavioral tests
remain a separate development/CI lane rather than a product runtime dependency.

Workbench dictionary coverage and translation maintenance use the native runner:

```sh
make report-full-language-pack-coverage
make check-full-language-pack-coverage
make plan-language-pack-translations
make export-language-pack-translation-batch LANGUAGE=de BATCH=extended-01
make apply-language-pack-translation-batch INPUT=tmp/reviewed-de-extended-01.json
```

The report reads the literal Workbench English copy contract, merges every
shipped pack fragment, and retains JSON plus Markdown evidence under `tmp/`.
It does not measure the whole product, Hub, Installer, built-in Spanish, or
feature-specific copy outside those two English source files. Invisible padding
and whitespace do not make English count as translated; a digit in an English
label is not an exemption either. Source-matched labels remain review items
(some technical terms and shared spellings can legitimately be identical).
The strict command is expected to fail until these outstanding items have been
translated or explicitly reviewed; do not restore an artificial 100% score.
The export/apply pair is deliberately review-oriented: applying a batch rejects
unknown languages, changed source text, incomplete key sets, source-matched
translations, and array-shape drift. The former network machine-translation
scripts are not part of the product or maintenance runtime; teams may fill an
exported batch with any external process, but only the native validator can
merge it into a shipped pack.

## Hub alignment

Hub is now wired to the same local-first copy philosophy through a lightweight
override registry:

- storage key: `hub.copy-overrides.v1`
- merge order: built-in dictionary (or English plus the requested shipped
  pack), then user defaults, then per-language user overrides
- current operator entry: `Home -> Guides -> Localization overrides`

Loading a shipped pack only updates the in-memory dictionary. Switching
languages does not write the user override registry or import manifest.
Clearing user overrides reveals the shipped labels again. Entries previously
saved by older builds are retained, not silently discarded as stock copy.

Hub currently accepts two local JSON entry shapes from that panel:

- a single language-pack envelope with `language` plus `overrides`
- a full Hub override registry with `defaults` and/or `languages`

Single-pack imports are merged into the current Hub override registry and kept
visible as pack metadata. Full-registry imports replace the current registry
snapshot in one go.

## Installer alignment

Installer currently uses a bounded adapter rather than a third standalone pack
family:

- built-in Installer copy still covers `en`, `zh`, `ja`, and `es`
- the language selector exposes the same 30 mainstream locale targets used by
  Workbench and Hub
- non-built-in Installer shell copy is derived from the matching Hub pack
- Installer-specific fields stay in the Installer adapter, not in Hub packs
- Pwdt is documented as Workbench-first, while Installer only exposes restricted
  diagnostics copy

This keeps the install/update surface localized enough for `daji 3.x` while
leaving room to add true `targetSurface: "installer"` packs later if Installer
copy grows beyond shell-level setup and diagnostics.

## Current contract

- schema: [language-pack.schema.json](../schemas/language-pack.schema.json)
- schema version: `kyuubiki.language-pack/v1`

Each pack is a JSON object with:

- `schema_version`
- `id`
- `language`
- optional `targetSurface` (`workbench` or `hub`; omit only for legacy local packs)
- `name`
- `version`
- optional `versionLine`
- optional `targetAppVersion`
- `source`
- `updatedAt`
- optional `description`
- `overrides`

`overrides` is a deep partial tree that patches the built-in workbench copy.
That means a pack does not need to redefine the whole dictionary; it only needs
to replace the keys it cares about.

## Example

```json
{
  "schema_version": "kyuubiki.language-pack/v1",
  "id": "fr-custom-pack",
  "language": "fr",
  "targetSurface": "workbench",
  "name": "French custom pack",
  "version": "2.0.0",
  "versionLine": "daji 3.x",
  "targetAppVersion": "2.0.0",
  "source": "imported",
  "updatedAt": "2026-05-21T00:00:00.000Z",
  "description": "Overrides a few high-traffic labels first.",
  "overrides": {
    "title": "Établi d'analyse structurelle",
    "rail": {
      "study": "Étude",
      "model": "Modèle",
      "library": "Historique",
      "system": "Système"
    },
    "assistantOpen": "Ouvrir l'assistant"
  }
}
```

## What the current implementation guarantees

- packs are stored locally in browser storage
- imported packs can override the active language immediately
- built-in copy remains the fallback for keys not supplied by the pack
- shipped catalog coverage is checked as 30 Workbench packs plus 30 Hub packs
- `targetSurface` prevents Workbench packs and Hub packs from being imported into
  the wrong UI surface once the pack declares a surface
- installed packs can be exported again from the same UI surface
- packs may declare a product-line target and a shipped app-version target so
  operators can see whether a pack was prepared for the current Workbench line
- shipped packs, catalog entries, Workbench local imports, and Hub override
  imports reject text that looks like HTML, JavaScript URLs, inline event
  handlers, browser-storage access, or script evaluation before it can enter UI
  copy state

## What it does not do yet

- no remote catalog download flow yet
- no signature or provenance chain yet
- no standalone Installer language-pack catalog yet; Installer reuses Hub pack
  availability through an adapter and lazily loads its own shell translations
- no full schema validator dependency in the browser yet; the importer currently
  does lightweight structural and unsafe-text checks, then relies on the
  override merge path

That last point is deliberate for now. The schema exists so the format can
stabilize early, even before the remote delivery and validation stack is wired
in.

## Recommended packaging posture

- keep `versionLine` aligned with the active line such as `daji 3.x`
- set `targetSurface` to `workbench` or `hub` for every newly generated pack
- set `targetAppVersion` when a pack is prepared against a specific shipped UI
  build such as `2.0.0`
- treat packs without either field as generic overrides, not as audited release
  assets
