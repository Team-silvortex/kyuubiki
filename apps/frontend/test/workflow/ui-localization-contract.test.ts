import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { auditCopyModule, compareCopyDebt, renderReview, type Baseline } from "../support/ui-copy-contract.ts";
import { checkModuleInventory, languages, modules, readJson, resolveRows, root } from "../support/ui-copy-probes.ts";
import { errorKey, subgraphLabels } from "../../src/components/workbench/workflow/subgraph/copy.ts";
import { LESE_FILE_BYTES, LESE_PROJECT_BYTES, LESE_MAX_FILES, LESE_MAX_BINDINGS } from "../../src/lib/projects/project-lese.ts";

test("the Lese editor explains binding, file type and actual project limits in every language", async () => {
  const rows = await resolveRows(modules["workbench.project-scripts"]);
  const en = rows.find(row => row.language === "en")!.labels as Record<string, string>;
  assert.equal(Object.keys(en).length, 35);
  for (const { language, labels } of rows) {
    const t = labels as typeof en;
    assert.deepEqual(Object.keys(t), Object.keys(en), language);
    assert.ok(t.selectFile?.trim(), language);
    assert.equal(new Set([t.empty, t.noMatch, t.selectFile]).size, 3, language);
    for (const [key, value] of Object.entries(t)) {
      assert.ok(value?.trim(), language + "/" + key);
      if (language !== "en" && en[key].length > 12) assert.notEqual(value, en[key], language + "/" + key);
    }
    for (const key of ["importFile", "invalid", "nameHint"]) assert.ok(t[key].includes(".lese"), language);
    assert.match(t.invalid, /UTF-8/, language);
    assert.deepEqual(t.size.match(/\d+/g)?.map(Number), [
      LESE_MAX_FILES, LESE_FILE_BYTES / 1024, LESE_PROJECT_BYTES / 1024, LESE_MAX_BINDINGS,
    ], language);
  }
});

test("saved model keys and blank studies explain the same limits in every language", async () => {
  for (const [id, length] of [["hub.credential", 23], ["workbench.truss-study", 39]] as const) {
    const rows = await resolveRows(modules[id]);
    const english = rows.find(r => r.language === "en")!.labels as Record<string, string>;
    assert.equal(Object.keys(english).length, length);
    for (const { language, labels } of rows) {
      const t = labels as typeof english;
      const at = id + "/" + language;
      assert.deepEqual(Object.keys(t), Object.keys(english), at);
      for (const [key, value] of Object.entries(t)) {
        assert.ok(value?.trim(), at + "/" + key);
      }
      const numbers = (text: string) => text.match(/\d+/g)?.map(Number);
      if (id === "hub.credential") {
        assert.match(t.local, /HTTPS/, at);
        assert.match(t.invalid, /ASCII/, at);
        assert.deepEqual(numbers(t.invalid), [1, 2400], at);
        assert.notEqual(t.confirmDelete, t.confirmReplace, at);
        assert.notEqual(t.session, t.active, at);
        const device = ["denied", "interaction", "inaccessible", "record", "lastReply", "noStore"];
        assert.equal(new Set(["missing", ...device].map(key => t[key])).size, device.length + 1, at);
        if (language !== "en") {
          for (const key of device) assert.notEqual(t[key], english[key], at + "/" + key);
        }
      } else {
        assert.match(t.forces, /Fx, Fy.*N/, at);
        assert.match(t.point, /X, Y/, at);
        assert.deepEqual(numbers(t.forces)?.slice(0, 2), [2, 4], at);
        assert.deepEqual(numbers(t.invalid), [10, 10000, 2, 4], at);
        assert.deepEqual(numbers(t.badPoint)?.sort((a,b) => a-b), [1, 10], at);
        assert.match(t.badPoint, /mm/, at);
        assert.match(t.badModulus, /GPa/, at);
        assert.deepEqual(numbers(t.badModulus), [1, 500], at);
        assert.notEqual(t.pass, t.fail, at);
      }
    }
  }
});

test("Hub distinguishes unsent and unconfirmed Lese steps in every language", async () => {
  const rows = await resolveRows(modules["hub.core"]);
  for (const { language, labels } of rows) {
    const { modelNotStarted, modelUnconfirmed } = (labels as { dynamic: Record<string, string> }).dynamic;
    assert.match(modelNotStarted, /Lese/, language);
    assert.ok(modelUnconfirmed?.trim(), language);
    assert.notEqual(modelNotStarted, modelUnconfirmed, language);
  }
});

test("UI copy inventory includes new feature dictionaries and the shared locale set", checkModuleInventory);

test("the model import hint names the exact Hub export action in each language", async () => {
  const hub = await resolveRows(modules["hub.research"]);
  const hints = await resolveRows(modules["workbench.model-import"]);
  const actions = new Map(hub.map(({ language, labels }) => [language, (labels as { design: string }).design]));
  for (const { language, labels } of hints) {
    const { hint, action } = labels as { hint: string; action: string };
    assert.match(hint, /JSON/, language);
    assert.equal(action, actions.get(language), language);
  }
});

test("the review list protects individual keys, languages and fallback types, not totals", () => {
  const audit = (de: Record<string, string>) => auditCopyModule("demo", [
    { language: "en", labels: { a: "Apply", b: "Stop" } }, { language: "de", labels: de },
  ]).debt;
  const known = { demo: audit({ a: "Anwenden", b: "Stop" }) };
  const swapped = { demo: audit({ a: "Apply\u200b", b: "Stopp" }) };
  assert.deepEqual(compareCopyDebt(known, swapped), {
    regressions: ["demo/de/a (english)"], resolved: ["demo/de/b (english)"],
  });
  assert.throws(() => audit({ a: "Anwenden" }), /empty or missing translation/);
  assert.throws(() => audit({ a: "\u200b", b: "Stopp" }), /empty or missing translation/);
  const hidden = auditCopyModule("demo", [
    { language: "en", labels: { b: "Stop" } },
    { language: "de", labels: { b: "Stop" }, supplied: {}, fallback: "en" },
  ]);
  assert.deepEqual(compareCopyDebt(known, { demo: hidden.debt }).regressions, ["demo/de/b (inherits-en)"]);
  assert.throws(() => auditCopyModule("demo", [
    { language: "en", labels: { a: "Run {count}" } }, { language: "de", labels: { a: "Start {id}" } },
  ]), /changed substitutions/);
});

test("subgraph labels keep local overrides isolated, typed and reversible", () => {
  const before = subgraphLabels("en");
  const custom = subgraphLabels("ja", { open: "Custom", gateRun: "  ", apply: 5, extra: "ignored" });
  assert.equal(custom.open, "Custom");
  assert.equal(custom.gateRun, "受け入れテストを実行");
  assert.equal(custom.apply, "下書きに適用");
  assert(!Object.hasOwn(custom, "extra"));
  assert.equal(subgraphLabels("en").open, "Subgraph canvas");
  assert.equal(subgraphLabels("es-MX").gateReport, "Exportar informe");
  assert.equal(subgraphLabels("en", null), before);
  assert.equal(errorKey(Error("name")), "duplicate");
  assert.equal(errorKey(Error("constructor")), "invalid");
  assert.equal(errorKey(new DOMException("Quota")), "storage");
});

test("all shipped subgraph dictionaries cover the entire editor and preserve engineering notation", async () => {
  const rows = await resolveRows(modules["workbench.subgraph"]);
  const keys = Object.keys(subgraphLabels("en")).sort();
  for (const { language, labels, supplied, fallback } of rows) {
    const copy = labels as ReturnType<typeof subgraphLabels>;
    if (fallback) {
      const slug = language.toLowerCase();
      const filename = "language-packs/workbench/" + slug;
      const base = readJson(filename + ".json");
      const fragment = readJson(filename + "/workflow-subgraph.json");
      assert.deepEqual(base, readJson("apps/workbench-gui/ui/" + filename + ".json"), language);
      assert.deepEqual(fragment, readJson("apps/workbench-gui/ui/" + filename + "/workflow-subgraph.json"), language);
      assert.equal(fragment.language, language);
      assert.equal(fragment.updatedAt, base.updatedAt);
      const original = base.overrides.workflowSubgraph;
      const extra = fragment.overrides.workflowSubgraph;
      assert.deepEqual([...Object.keys(original), ...Object.keys(extra)].sort(), keys, language);
      assert.deepEqual(supplied, { ...original, ...extra }, language + ": stale generated payload");
      assert.deepEqual(copy, supplied, language + ": fallback in resolved editor");
    }
    assert.deepEqual(Object.keys(copy).sort(), keys, language);
    for (const [key, text] of Object.entries(copy)) {
      assert.doesNotMatch(text, /[\u200B\u2060\uFEFF\uFB50-\uFDFF\uFE70-\uFEFF]/u, language + "/" + key);
      if (text.length > 25 && language !== "en") assert.notEqual(text, subgraphLabels("en")[key as keyof typeof copy], language + "/" + key);
    }
    for (const token of ["×", "100", "%", "/nodes/*/displacement"]) assert.ok(copy.gateFormula.includes(token), language + ": " + token);
    assert.match(copy.gateObserved, /Δ/u);
    assert.match(copy.gateAllowed, /Δ/u);
    assert.match(copy.gateLocal, /JSON/);
    assert.match(copy.gateSize, /128/);
    assert.match(copy.trialHint, /Orchestra/);
    assert.match(copy.hint, /Shift/);
    assert.match(copy.depth, /16/);
    assert.match(copy.duplicate, /80/);
  }
});

test("Hub project library, workflow catalog and handoffs ship without implicit fallback", async () => {
  const rows = await resolveRows(modules["hub.core"]);
  type Copy = Record<string, Record<string, string>>;
  const en = rows.find(row => row.language === "en")!.labels as Copy;
  const keys = {
    library: Object.keys(en.library),
    dynamic: Object.keys(en.dynamic).filter(key =>
      /^(handoff|managedWorkloads|workflowCatalog|workload|restoredWorkloadContext|loadedWorkloadContext|removedWorkload)/.test(key)),
    bundles: ["create"],
  };
  for (const { language, labels, supplied, fallback } of rows) {
    const copy = labels as Copy;
    if (fallback) {
      const path = "language-packs/hub/" + language.toLowerCase() + ".json";
      const pack = readJson(path);
      assert.deepEqual(pack, readJson("apps/installer-gui/ui/" + path), language + ": stale Installer mirror");
      assert.deepEqual(pack.overrides, supplied, language + ": stale Hub pack");
    }
    for (const [group, names] of Object.entries(keys)) {
      for (const name of names) {
        const where = language + "/" + group + "." + name;
        const value = copy[group][name];
        assert.ok(value?.trim(), where);
        if (fallback) assert.equal((supplied as Copy)[group]?.[name], value, where);
        if (language !== "en" && en[group][name].length > 25) assert.notEqual(value, en[group][name], where);
      }
    }
    assert.match(copy.dynamic.workloadInvalidList, /\bworkloads\b/, language);
  }
});

test("Hub runtime, deploy, observe and tools are supplied in every pack, not borrowed from English", async () => {
  const rows = await resolveRows(modules["hub.core"]);
  type PanelCopy = {
    panels: Record<string, { tabs: string[] }>;
    sections: Record<string, { title: string; copy: string }>;
    nav: Record<string, string>;
    dynamic: Record<string, string>;
  };
  const en = rows.find(row => row.language === "en")!.labels as PanelCopy;
  const dynamic = ["modelControl", "noLogLines", "hotStatusRefreshed", "hotLogRefreshed", "hotLogCopied",
    "runtimeLogRefreshed", "runtimeLogCopied", "hotLogCleared", "packagingRefreshed", "runtimeWatchPlaceholder",
    "focusedPanelPage", "focusedHomePage", "openedHomeTarget"];
  for (const { language, labels, supplied, fallback } of rows) {
    const copy = labels as PanelCopy;
    const source = fallback ? supplied as PanelCopy : copy;
    assert.deepEqual(source.panels, copy.panels, language + ": a panel is inheriting fallback labels");
    for (const group of ["runtimes", "deploy", "observe", "tools"]) {
      const where = language + "/" + group;
      assert.equal(copy.panels[group].tabs.length, 3, where);
      assert.deepEqual(source.sections[group], copy.sections[group], where);
      assert.equal(source.nav[group], copy.nav[group], where);
      if (language !== "en") assert.notEqual(copy.sections[group].copy, en.sections[group].copy, where);
    }
    for (const key of dynamic) {
      const where = language + "/dynamic." + key;
      assert.ok(copy.dynamic[key]?.trim(), where);
      assert.equal(source.dynamic[key], copy.dynamic[key], where);
      if (language !== "en" && en.dynamic[key].length > 25) assert.notEqual(copy.dynamic[key], en.dynamic[key], where);
    }
  }
});

test("UI module localization has no new or stale review coordinates", async t => {
  t.mock.method(globalThis, "fetch", async (url: string) => {
    assert.match(url, /^\.\/language-packs\/hub\/[a-z-]+\.json$/);
    return Response.json(readJson("apps/installer-gui/ui/" + url.slice(2)));
  });
  const actual: Baseline = {};
  const summary: Record<string, unknown> = {};
  for (const [id, module] of Object.entries(modules)) {
    const rows = await resolveRows(module);
    assert.deepEqual(rows.map(r => r.language), languages, id);
    const { debt, ...result } = auditCopyModule(id, rows);
    actual[id] = debt;
    summary[id] = result;
    if (id === "hub.core") {
      const fields = ["home.tabs.start", "home.tabs.library", "home.tabs.guides", "home.tabs.bundles",
          "home.actions.start", "home.actions.sync", "home.actions.open"];
      for (const group of debt) {
        if (group.reason !== "english") {
          assert(!group.keys.some(key => fields.includes(key)), id + ": required labels missing: " + JSON.stringify(group));
        }
      }
    }
  }

  const dir = new URL("tmp/ui-localization/", root);
  mkdirSync(dir, { recursive: true });
  const schema = "kyuubiki.ui-copy-review/v1";
  // A candidate under tmp/ never changes the checked-in review list.
  writeFileSync(new URL("candidate.json", dir), renderReview(schema, actual));
  const expected = readJson("config/localization/ui-copy-review.json");
  assert.equal(expected.schema_version, schema);
  const delta = compareCopyDebt(expected.modules, actual);
  writeFileSync(new URL("summary.json", dir), JSON.stringify({
    schema_version: "kyuubiki.ui-copy-report/v1", languages, modules: summary, ...delta,
  }, null, 2) + "\n");
  t.diagnostic(Object.keys(summary).length + " modules x " + languages.length + " locales; see tmp/ui-localization/");
  assert.deepEqual(Object.keys(actual).sort(), Object.keys(expected.modules).sort(), "Module inventory changed");
  for (const [reason, entries] of Object.entries(delta)) {
    assert.equal(entries.length, 0, reason + ": " + entries.slice(0, 12).join(", ") + "; see tmp/ui-localization/summary.json");
  }
});
