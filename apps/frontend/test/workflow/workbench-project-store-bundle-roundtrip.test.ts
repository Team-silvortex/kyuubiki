import test from "node:test";
import assert from "node:assert/strict";

import JSZip from "jszip";
import { createWorkbenchProjectContext } from "../../src/lib/workbench/project-context.ts";
import { WORKBENCH_API_BASE_URL_STORAGE_KEY } from "../../src/lib/api/backend-target.ts";
import { writeInMemoryWorkbenchSecrets } from "../../src/lib/workbench/workbench-secrets.ts";
import { getWorkbenchLibraryMutations } from "../../src/components/workbench/workbench-library-mutations.ts";

import {
  importWorkbenchProjectBundle,
  openPersistedWorkbenchModel,
  openPersistedWorkbenchVersionById,
} from "../../src/components/workbench/workbench-persisted-model-controller.ts";
import { emptyProjectLese, saveLeseAsset } from "../../src/lib/projects/project-lese.ts";
import { exportProjectBundle } from "../../src/lib/models/modeler-export.ts";
import {
  defaultProjectFileManifest,
  exportProjectBundleZip,
  parseProjectBundleFile,
} from "../../src/lib/projects/project-format.ts";
import {
  readWorkspaceStoreManifest,
  STORE_MANIFEST_SCHEMA_VERSION,
  STORE_MANIFEST_STORAGE_KEY,
  type WorkspaceStoreManifest,
} from "../../src/lib/workbench/store-manifest.ts";

class MemoryStorage implements Storage {
  private readonly records = new Map<string, string>();
  failWrites = false;

  get length() {
    return this.records.size;
  }

  clear() {
    this.records.clear();
  }

  getItem(key: string) {
    return this.records.get(key) ?? null;
  }

  key(index: number) {
    return [...this.records.keys()][index] ?? null;
  }

  removeItem(key: string) {
    this.records.delete(key);
  }

  setItem(key: string, value: string) {
    if (this.failWrites) throw new Error("storage write failed");
    this.records.set(key, String(value));
  }
}

const storage = new MemoryStorage();
const originalWindowDescriptor = Object.getOwnPropertyDescriptor(globalThis, "window");

test.before(() => {
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { localStorage: storage, dispatchEvent: () => true } as unknown as Window,
  });
});

test.beforeEach(() => {
  storage.clear();
  storage.failWrites = false;
  writeInMemoryWorkbenchSecrets({});
});

test.after(() => {
  writeInMemoryWorkbenchSecrets({});
  if (originalWindowDescriptor) Object.defineProperty(globalThis, "window", originalWindowDescriptor);
  else Reflect.deleteProperty(globalThis, "window");
});

function storeManifest(projectId = "source-project"): WorkspaceStoreManifest {
  return {
    schema_version: STORE_MANIFEST_SCHEMA_VERSION,
    project_id: projectId,
    updated_at: "2026-08-28T00:00:00.000Z",
    entries: [{
      id: "solve-qualified",
      kind: "operator",
      title: "Qualified solver",
      version: "2.17.0",
      source_id: "qualification",
      package_ref: "store://qualification/solve-qualified@2.17.0",
      target: "operators/solve-qualified",
      installed_at: "2026-08-28T00:00:00.000Z",
    }],
  };
}

function projectBundleJson(format: "pretty" | "compact" = "pretty") {
  return exportProjectBundle({
    project: {
      project_id: "source-project",
      name: "Store roundtrip",
      description: "Store bundle qualification",
      inserted_at: "2026-08-28T00:00:00.000Z",
      updated_at: "2026-08-28T00:00:00.000Z",
      models: [],
    },
    models: [],
    modelVersions: [],
    storeManifest: storeManifest(),
  }, format);
}

test("compact archives keep original JSON, both layout paths, and the complete result field", async () => {
  const nodes = Array.from({ length: 512 }, (_, id) => ({ id, x: id % 32, y: Math.floor(id / 32) }));
  const snapshot = { nodes, name: "Plate A" };
  const result = { job_id: "load-a", status: "completed", result: { ux: nodes.map(({ x }) => x / 1000) } };
  const compact = projectBundleJson("compact");
  assert.ok(!compact.includes("\n"));
  assert.ok(projectBundleJson().includes("\n"));
  const input = { ...JSON.parse(compact), workspace_snapshot: snapshot, results: [result] };
  const original = JSON.stringify(input, null, 2);
  const blob = await exportProjectBundleZip(original);
  const archive = await JSZip.loadAsync(await blob.arrayBuffer());
  assert.equal(await archive.file("project.json")?.async("string"), original);
  const paths = defaultProjectFileManifest();
  for (const [expected, legacy, current] of [
    [snapshot, "workspace/current-model.json", paths.workspace_snapshot_path],
    [[result], "results/results.json", `${paths.result_directory}/index.json`],
    [result, "results/load-a.json", `${paths.result_directory}/load-a.json`],
  ] as const) {
    assert.equal(await archive.file(legacy)?.async("string"), JSON.stringify(expected));
    assert.equal(await archive.file(current)?.async("string"), JSON.stringify(expected));
  }

  // Exercise the archive fallback reader rather than just re-reading project.json.
  archive.file("project.json", compact);
  const fallback = await archive.generateAsync({ type: "blob" });
  const reopened = await parseProjectBundleFile(new File([fallback], "plate.kyuubiki"));
  assert.deepEqual(reopened.workspace_snapshot, snapshot);
  assert.deepEqual(reopened.results, [result]);
});

test("project archives preserve Store manifest assets and references", async () => {
  const bundleBlob = await exportProjectBundleZip(projectBundleJson());
  const archive = await JSZip.loadAsync(await bundleBlob.arrayBuffer());
  const manifestPath = defaultProjectFileManifest().store_manifest_path;
  const archivedManifest = archive.file(manifestPath);

  assert.ok(archivedManifest);
  assert.ok(archive.file(`${manifestPath}.meta`));
  assert.deepEqual(JSON.parse(await archivedManifest.async("string")), storeManifest());

  const parsed = await parseProjectBundleFile(new File([bundleBlob], "store-roundtrip.kyuubiki"));
  assert.deepEqual(parsed.store_manifest, storeManifest());
  const projectAsset = parsed.asset_catalog?.find((entry) => entry.kind === "project");
  const storeAsset = parsed.asset_catalog?.find((entry) => entry.kind === "store_manifest");
  assert.ok(projectAsset);
  assert.ok(storeAsset);
  assert.ok(parsed.asset_references?.some((reference) =>
    reference.from_guid === projectAsset.guid &&
    reference.relation === "store_manifest_for" &&
    reference.to_guid === storeAsset.guid));
});

test("editing one project script keeps installed operators and saved automation independent", async () => {
  const when = "2026-12-22T00:00:00.000Z";
  const template = { projectId: "source-project", name: "Review", updatedAt: when };
  const guid = "6cb320c5-7251-402d-bcea-081643386587";
  const input = {
    ...JSON.parse(projectBundleJson("compact")),
    automation_presets: [{ ...template, presetId: "review-steps",
      macro: { id: "inspect", steps: [{ action: "project/listScripts" }] } }],
    snippet_presets: [{ ...template, presetId: "review-snippet", snippetId: "project", parameters: { limit: 3 } }],
    lese: saveLeseAsset(emptyProjectLese(), { guid, name: "Review.lese", source: "fn main() = 0" }, [null], []),
  };
  const pack = async (body: unknown) => JSZip.loadAsync(await (await exportProjectBundleZip(JSON.stringify(body))).arrayBuffer());
  const open = async (archive: JSZip) => parseProjectBundleFile(
    new File([await archive.generateAsync({ type: "arraybuffer" })], "review.kyuubiki"));
  const zip = await pack(input);
  zip.file("Assets/Scripts/Review.lese", "fn main() = 1");
  const first = await open(zip);
  const next = await open(await pack(first));
  assert.equal(next.lese?.scripts[0].source, "fn main() = 1");
  assert.deepEqual(next.lese?.bindings, input.lese.bindings);
  assert.deepEqual(next.store_manifest, input.store_manifest);
  assert.deepEqual(next.automation_presets, input.automation_presets);
  assert.deepEqual(next.snippet_presets, input.snippet_presets);
  assert.deepEqual(first.asset_references, next.asset_references);
  for (const kind of ["store_manifest", "automation_preset", "snippet_preset", "lese_script"]) {
    assert.equal(next.asset_catalog?.filter(asset => asset.kind === kind).length, 1);
  }
});

type ImportEffects = Parameters<typeof importWorkbenchProjectBundle>[1];

function importEffects(state: { selectedProjectId: string | null; messages: string[]; alerts: Array<{ id: string; message: string }> }): ImportEffects {
  return {
    projectContext: createWorkbenchProjectContext({ projectId: state.selectedProjectId, modelId: null, versionId: null }),
    activeMaterial: "steel",
    createModel: async () => { throw new Error("unexpected model import"); },
    createModelVersion: async () => { throw new Error("unexpected version import"); },
    updateModel: async () => { throw new Error("unexpected rename"); },
    createProject: async () => ({ project: { project_id: "imported-project" } }),
    fetchModel: async () => { throw new Error("unused"); },
    fetchModelVersion: async () => { throw new Error("unused"); },
    formatImportNotice: () => ({ id: "import-notice", message: "notice" }),
    historyActionLabel: "history",
    importActionLabel: "import",
    importFailedLabel: "import failed",
    importedModelLabel: "model imported",
    importedProjectLabel: "project imported",
    importedVersionLabel: "version imported",
    recordHistory: () => {},
    refreshProjects: async () => {},
    refreshVersions: async () => {},
    resetActiveResult: () => {},
    setActiveMaterial: () => {},
    setAxialForm: () => {},
    setBeamModel: () => {},
    setFrameModel: () => {},
    setHeatBarModel: () => {},
    setHeatPlaneModel: () => {},
    setImportNotice: () => {},
    setLoadedModelName: () => {},
    setMessage: (message) => state.messages.push(message),
    setModelVersions: () => {},
    setParametric: () => {},
    setPlaneModel: () => {},
    setPlaneResultField: () => {},
    setSelectedModelId: () => {},
    setSelectedProjectId: (projectId) => { state.selectedProjectId = projectId; },
    setSelectedVersionId: () => {},
    setSpring2dModel: () => {},
    setSpring3dModel: () => {},
    setSpringModel: () => {},
    setStudyKind: () => {},
    setSystemAlerts: (update) => {
      state.alerts = typeof update === "function" ? update(state.alerts) : update;
    },
    setThermalBarModel: () => {},
    setThermalBeamModel: () => {},
    setThermalFrameModel: () => {},
    setThermalTruss3dModel: () => {},
    setThermalTrussModel: () => {},
    setTorsionModel: () => {},
    setTruss3dModel: () => {},
    setTrussModel: () => {},
    storeManifestPersistenceFailedLabel: "store manifest persistence failed",
    updateModelVersion: async () => ({ version: {} }),
  };
}

for (const failed of [false, true]) {
  test(`project import source change after creation suppresses ${failed ? "old errors" : "local persistence and recovery"}`, async () => {
    const state = { selectedProjectId: "existing-project" as string | null, messages: [] as string[], alerts: [] as Array<{ id: string; message: string }> };
    const effects = importEffects(state);
    storage.setItem(WORKBENCH_API_BASE_URL_STORAGE_KEY, "https://source-a.invalid");
    effects.createProject = async () => {
      storage.setItem(WORKBENCH_API_BASE_URL_STORAGE_KEY, "https://source-b.invalid");
      if (failed) throw new Error("old source create failed");
      return { project: { project_id: "imported-project" } };
    };
    let reads = 0;
    effects.refreshProjects = async () => { reads += 1; };
    await importWorkbenchProjectBundle(new File([projectBundleJson()], "source-change.kyuubiki.json"), effects);
    assert.equal(reads, 0, "old-source import cannot refresh the new backend");
    assert.equal(storage.getItem(STORE_MANIFEST_STORAGE_KEY), null, "old-source manifest cannot become new-source local state");
    assert.equal(state.selectedProjectId, "existing-project");
    assert.deepEqual(state.messages, []);
    assert.deepEqual(state.alerts, []);
  });
}

function modelImportFixture(boundary: (phase: string) => Promise<void>) {
  const state = { selectedProjectId: "existing-project" as string | null, messages: [] as string[], alerts: [] as Array<{ id: string; message: string }> };
  const effects = importEffects(state);
  const bundle = JSON.parse(projectBundleJson());
  const model = { project_id: "source-project", model_id: "source-model", name: "Imported research", kind: "truss_2d",
    latest_version_id: "source-version-2", model_schema_version: "kyuubiki.model/v1", inserted_at: "", updated_at: "",
    payload: { kind: "truss_2d", name: "Imported research", youngs_modulus_gpa: 210,
      nodes: [{ id: "n1", x: 0, y: 0 }, { id: "n2", x: 1, y: 0 }],
      elements: [{ id: "e1", node_i: 0, node_j: 1, area: 0.01, youngs_modulus: 210e9 }] } };
  bundle.models = [model];
  bundle.model_versions = [1, 2].map((number) => ({ ...model, version_id: `source-version-${number}`, version_number: number }));
  const file = new File([], "scoped-import.kyuubiki.json");
  file.text = async () => { await boundary("parse"); return JSON.stringify(bundle); };
  effects.createProject = async () => { await boundary("project"); return { project: { project_id: "imported-project" } }; };
  const owner = { project_id: "imported-project", model_id: "imported-model" };
  const version = { ...owner, version_id: "imported-version-1", name: "Initial version" };
  effects.createModel = async () => { await boundary("model"); return { model: {
    ...owner, latest_version_id: version.version_id, versions: [version],
  } }; };
  effects.updateModelVersion = async (_, input) => { await boundary("rename"); return { version: { ...version, ...input } }; };
  effects.createModelVersion = async () => { await boundary("version"); return { version: { ...owner, version_id: "imported-version-2" } }; };
  effects.refreshProjects = async () => { await boundary("catalog"); };
  effects.refreshVersions = async () => { await boundary("history"); };
  return { state, effects, file, bundle };
}

test("model names remain distinct from version names after importing multiple revisions", async () => {
  const { state, effects, file, bundle } = modelImportFixture(async () => {});
  const owner = "Assembly";
  bundle.models[0].name = owner;
  bundle.model_versions[0].name = "Sketch";
  bundle.model_versions[1].name = "Recheck";
  const writes: string[] = [];
  const { createModel, updateModelVersion, createModelVersion } = effects;
  effects.createModel = async (id, input) => { writes.push(input.name); return createModel(id, input); };
  effects.updateModelVersion = async (id, input) => { writes.push(input.name); return updateModelVersion(id, input); };
  effects.createModelVersion = async (id, input) => { writes.push(input.name); return createModelVersion(id, input); };
  effects.updateModel = async (model_id, { name }) => {
    writes.push(name);
    return { model: { model_id, name, project_id: "imported-project" } };
  };
  await importWorkbenchProjectBundle(file, effects);
  assert.equal(state.messages.at(-1), "project imported");
  assert.deepEqual(writes, ["Assembly", "Sketch", "Recheck", "Assembly"]);
});

for (const problem of ["model owner", "model alias", "initial owner", "rename owner", "version owner", "version alias"]) {
  test("ambiguous import receipts stop before attaching scripts: " + problem, async () => {
    const { state, effects, file, bundle } = modelImportFixture(async () => {});
    if (problem === "model alias") bundle.models.push({ ...bundle.models[0], model_id: "second" });
    const ids = bundle.models.map((model: { model_id: string }) => model.model_id);
    bundle.lese = saveLeseAsset(emptyProjectLese(), {
      guid: "6cb320c5-7251-402d-bcea-081643386587", name: "Review.lese", source: "fn main() = 1",
    }, ids, ids);
    let checks = 0, opened = 0;
    effects.scripts = { checkImport: async () => { checks++; },
      open: () => { opened++; throw new Error("unexpected script write"); } };
    const { createModel, updateModelVersion, createModelVersion } = effects;
    effects.createModel = async (...args) => {
      const response = await createModel(...args);
      if (problem === "model owner") response.model.project_id = "another";
      if (problem === "initial owner") response.model.versions[0].model_id = "another";
      return response;
    };
    effects.updateModelVersion = async (...args) => {
      const response = await updateModelVersion(...args);
      if (problem === "rename owner") response.version.project_id = "another";
      return response;
    };
    effects.createModelVersion = async (...args) => {
      const response = await createModelVersion(...args);
      if (problem === "version owner") response.version.project_id = "another";
      if (problem === "version alias") response.version.version_id = "imported-version-1";
      return response;
    };
    await importWorkbenchProjectBundle(file, effects);
    assert.equal(checks, 1);
    assert.equal(opened, 0);
    assert.equal(state.selectedProjectId, "existing-project");
    assert.match(state.messages.at(-1) ?? "", /invalid_import_receipt/);
  });
}

for (const phase of ["parse", "project", "model", "rename", "version", "catalog", "history"]) {
  for (const sameFile of [true, false]) for (const failed of [false, true]) {
    test(`pending import ${phase} excludes ${sameFile ? "same" : "other"} file before parsing; failure=${failed}`, async () => {
      let release!: () => void, reached!: () => void, shouldFail = failed, reads = 0;
      const gate = new Promise<void>((resolve) => { release = resolve; });
      const waiting = new Promise<void>((resolve) => { reached = resolve; });
      const calls: string[] = [];
      const fixture = modelImportFixture(async (step) => {
        calls.push(step);
        if (step !== phase) return;
        reached(); await gate;
        if (shouldFail) throw new Error("original import failed");
      });
      const first = importWorkbenchProjectBundle(fixture.file, fixture.effects);
      await waiting;
      const originalText = fixture.file.text, duplicate = sameFile ? fixture.file : new File([], "other.kyuubiki.json");
      duplicate.text = async () => { reads += 1; throw new Error("duplicate file must not be parsed"); };
      const ownsIntent = fixture.effects.projectContext.capture(), before = [...calls];
      try {
        await importWorkbenchProjectBundle(duplicate, fixture.effects);
        assert.equal(reads, 0, "overlapping import is rejected before parsing or changing intent");
        assert.equal(ownsIntent(), true);
        assert.deepEqual(calls, before, "no request is queued or borrowed from the original import");
        assert.match(fixture.state.messages.at(-1) ?? "", /WORKBENCH_LIBRARY_WRITE_PENDING/);
      } finally { fixture.file.text = originalText; release(); await first; }
      assert.equal(fixture.state.messages.at(-1), failed ? "original import failed" : "project imported");
      shouldFail = false;
      const creations = calls.filter((step) => step === "project").length;
      await importWorkbenchProjectBundle(fixture.file, fixture.effects);
      assert.equal(calls.filter((step) => step === "project").length, creations + 1, "only an explicit later import creates another project");
      assert.equal(fixture.state.messages.at(-1), "project imported");
    });
  }
}

for (const phase of ["model", "rename", "version", "catalog", "history"]) {
  test(`import protects its created project through ${phase} but leaves unrelated work available`, async () => {
    let release!: () => void, reached!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const waiting = new Promise<void>((resolve) => { reached = resolve; });
    const fixture = modelImportFixture(async (step) => { if (step === phase) { reached(); await gate; } });
    const first = importWorkbenchProjectBundle(fixture.file, fixture.effects);
    await waiting;
    const registry = getWorkbenchLibraryMutations(fixture.effects.projectContext);
    try {
      for (const target of [{ kind: "project", projectId: "imported-project" },
        { kind: "model", projectId: "imported-project", modelId: "imported-model" }] as const) {
        await assert.rejects(registry.run(target, async () => {}, "wait"), /WORKBENCH_LIBRARY_WRITE_PENDING/);
      }
      await registry.run({ kind: "project", projectId: "other-project" }, async () => {}, "wait");
      await registry.run({ kind: "createProject" }, async () => {}, "wait");
    } finally { release(); await first; }
    await registry.run({ kind: "project", projectId: "imported-project" }, async () => {}, "wait");
    assert.equal(fixture.state.messages.at(-1), "project imported");
  });
}

for (const change of ["stay", "intent", "backend"]) {
  test(`import admission localizes busy feedback without replacing newer ${change} feedback`, async () => {
    storage.setItem(WORKBENCH_API_BASE_URL_STORAGE_KEY, "https://source-a.invalid");
    let release!: () => void, reached!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const waiting = new Promise<void>((resolve) => { reached = resolve; });
    const fixture = modelImportFixture(async (step) => { if (step === "project") { reached(); await gate; } });
    fixture.effects.language = "zh";
    const first = importWorkbenchProjectBundle(fixture.file, fixture.effects);
    await waiting;
    try {
      const second = importWorkbenchProjectBundle(fixture.file, fixture.effects);
      if (change === "intent") fixture.effects.projectContext.begin();
      if (change === "backend") storage.setItem(WORKBENCH_API_BASE_URL_STORAGE_KEY, "https://source-b.invalid");
      if (change !== "stay") fixture.state.messages.push("Newer feedback");
      await second;
      if (change === "stay") assert.match(fixture.state.messages.at(-1) ?? "", /WORKBENCH_LIBRARY_WRITE_PENDING: 此项目/);
      else assert.deepEqual(fixture.state.messages, ["Newer feedback"]);
    } finally { release(); await first; }
    if (change !== "stay") assert.deepEqual(fixture.state.messages, ["Newer feedback"]);
  });
}

for (const phase of ["parse", "project", "model", "rename", "version", "catalog", "history"]) {
  for (const change of ["backend", "credentials", "disposed"]) for (const failed of [false, true]) {
    test(`project import ${phase} ${failed ? "failure" : "receipt"} stops after ${change} changes`, async () => {
      storage.setItem(WORKBENCH_API_BASE_URL_STORAGE_KEY, "https://source-a.invalid");
      const calls: string[] = [];
      let stoppedAt: string[] | undefined, before: typeof fixture.state | undefined, manifest: string | null = null;
      const fixture = modelImportFixture(async (step) => {
        calls.push(step);
        if (step !== phase) return;
        if (change === "backend") storage.setItem(WORKBENCH_API_BASE_URL_STORAGE_KEY, "https://source-b.invalid");
        else if (change === "credentials") writeInMemoryWorkbenchSecrets({ controlPlaneApiToken: "fixture-next-token" });
        else fixture.effects.projectContext.dispose();
        stoppedAt = [...calls]; before = structuredClone(fixture.state); manifest = storage.getItem(STORE_MANIFEST_STORAGE_KEY);
        if (failed) throw new Error(`obsolete ${step} failure`);
      });
      await importWorkbenchProjectBundle(fixture.file, fixture.effects);
      assert.ok(stoppedAt, "the selected asynchronous boundary must actually run");
      assert.deepEqual(calls, stoppedAt, "no later write or read may use the changed authority");
      assert.deepEqual(fixture.state, before, "an obsolete import cannot publish bindings, warnings or failure messages");
      assert.equal(storage.getItem(STORE_MANIFEST_STORAGE_KEY), manifest, "already persisted local data is preserved, no new local import writes occur");
    });
  }
}

test("same-source project selection still lets an accepted import finish without replacing newer work", async () => {
  const calls: string[] = [];
  const fixture = modelImportFixture(async (step) => {
    calls.push(step);
    if (step === "project") {
      fixture.effects.projectContext.update({ projectId: "newer-project", modelId: null, versionId: null });
      fixture.state.selectedProjectId = "newer-project";
      fixture.state.messages.push("Newer workspace");
    }
  });
  await importWorkbenchProjectBundle(fixture.file, fixture.effects);
  assert.deepEqual(calls, ["parse", "project", "model", "rename", "version", "catalog"]);
  assert.equal(fixture.state.selectedProjectId, "newer-project");
  assert.deepEqual(fixture.state.messages, ["Newer workspace"]);
  assert.equal(readWorkspaceStoreManifest("imported-project").entries.length, 1);
});

test("disposed project import cannot parse a file or start a transition", async () => {
  const fixture = modelImportFixture(async () => assert.fail("disposed owner cannot start import"));
  fixture.effects.startTransition = () => assert.fail("disposed owner cannot start transition");
  fixture.effects.projectContext.dispose();
  await importWorkbenchProjectBundle(fixture.file, fixture.effects);
  assert.deepEqual(fixture.state.messages, []);
});

test("import replaces an existing selection directly with the remapped historical version", async () => {
  const { effects, file, bundle, state } = modelImportFixture(async () => {});
  bundle.active_model_id = "source-model";
  bundle.active_version_id = "source-version-1";
  const { selection, update } = effects.projectContext;
  update({ projectId: "existing-project", modelId: "existing-model", versionId: "existing-revision" });
  effects.setSelectedProjectId = selection.setSelectedProjectId;
  effects.setSelectedModelId = selection.setSelectedModelId;
  effects.setSelectedVersionId = selection.setSelectedVersionId;
  const observed: ReturnType<typeof selection.current>[] = [];
  const unsubscribe = selection.subscribe(() => observed.push(selection.current()));
  await importWorkbenchProjectBundle(file, effects);
  unsubscribe();
  assert.equal(state.messages.at(-1), "project imported");
  assert.deepEqual(observed, [{ projectId: "imported-project", modelId: "imported-model", versionId: "imported-version-1" }]);
});

test("import busy callback and returned promise remain pending through final history recovery", async () => {
  let release!: () => void, reached!: () => void, finished = false, callbackResult: unknown;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const reading = new Promise<void>((resolve) => { reached = resolve; });
  const fixture = modelImportFixture(async (phase) => { if (phase === "history") { reached(); await gate; } });
  fixture.effects.startTransition = (callback) => { callbackResult = callback(); };
  const operation = importWorkbenchProjectBundle(fixture.file, fixture.effects).then(() => { finished = true; });
  try {
    await reading;
    assert.deepEqual(fixture.effects.projectContext.current(), { projectId: "imported-project",
      modelId: "imported-model", versionId: "imported-version-2" }, "history reads require the remapped model context before React commits selection");
    assert.ok(callbackResult instanceof Promise, "React needs the async callback to retain its busy state");
    assert.equal(finished, false);
    assert.deepEqual(fixture.state.messages, [], "success is not published before final history recovery");
  } finally { release(); await operation; }
  assert.equal(fixture.state.selectedProjectId, "imported-project");
  assert.equal(fixture.state.messages.at(-1), "project imported");
});

for (const navigation of ["stay", "switch", "away-and-back", "new-intent"]) {
  test(`project import final history failure preserves feedback ownership: ${navigation}`, async () => {
    const fixture = modelImportFixture(async (phase) => {
      if (phase !== "history") return;
      const context = fixture.effects.projectContext, selection = context.current();
      if (navigation === "new-intent") context.begin();
      else if (navigation !== "stay") context.update({ projectId: "newer-project", modelId: null, versionId: null });
      if (navigation === "away-and-back") context.update(selection);
      if (navigation !== "stay") fixture.state.messages.push("Newer operation");
      throw new Error("history unavailable");
    });
    await importWorkbenchProjectBundle(fixture.file, fixture.effects);
    assert.deepEqual(fixture.state.messages, [navigation === "stay" ? "history unavailable" : "Newer operation"]);
    assert.equal(fixture.state.alerts.length, navigation === "stay" ? 1 : 0);
  });
}

test("project import rewrites and persists the Store manifest for the new project", async () => {
  const state = { selectedProjectId: null as string | null, messages: [] as string[], alerts: [] as Array<{ id: string; message: string }> };
  await importWorkbenchProjectBundle(
    new File([projectBundleJson()], "store-roundtrip.kyuubiki.json", { type: "application/json" }),
    importEffects(state),
  );

  assert.equal(state.selectedProjectId, "imported-project");
  assert.equal(state.messages.at(-1), "project imported");
  assert.deepEqual(state.alerts, []);
  const importedManifest = readWorkspaceStoreManifest("imported-project");
  assert.equal(importedManifest.project_id, "imported-project");
  assert.equal(importedManifest.entries[0]?.id, "solve-qualified");
  assert.ok(storage.getItem(STORE_MANIFEST_STORAGE_KEY));
});

test("project import reports Store persistence failure without discarding imported project data", async () => {
  const state = { selectedProjectId: null as string | null, messages: [] as string[], alerts: [] as Array<{ id: string; message: string }> };
  storage.failWrites = true;
  await importWorkbenchProjectBundle(
    new File([projectBundleJson()], "store-roundtrip.kyuubiki.json", { type: "application/json" }),
    importEffects(state),
  );

  assert.equal(state.selectedProjectId, "imported-project");
  assert.equal(state.messages.at(-1), "project imported");
  assert.ok(state.alerts.some((alert) =>
    alert.id === "project-import-store-manifest-warning" &&
    alert.message === "store manifest persistence failed"));
  assert.equal(storage.getItem(STORE_MANIFEST_STORAGE_KEY), null);
});

test("project import validates the workspace payload before creating persistent records", async () => {
  const state = { selectedProjectId: "existing-project" as string | null, messages: [] as string[], alerts: [] as Array<{ id: string; message: string }> };
  const effects = importEffects(state);
  let creations = 0;
  effects.createProject = async () => { creations += 1; return { project: { project_id: "unexpected" } }; };
  const bundle = { ...JSON.parse(projectBundleJson()), workspace_snapshot: { kind: "unknown-study" } };
  await importWorkbenchProjectBundle(new File([JSON.stringify(bundle)], "invalid.kyuubiki.json"), effects);
  assert.equal(creations, 0);
  assert.equal(state.selectedProjectId, "existing-project");
  assert.ok(state.alerts.some((alert) => alert.id === "project-import-error"));
  assert.notEqual(state.messages.at(-1), "project imported");
});

test("a stored kind is enough for SDK payloads and conflicts do not displace the current model", async () => {
  const { effects, bundle } = modelImportFixture(async () => {});
  const version = bundle.model_versions[0];
  const id = version.version_id;
  const payload = {
    nodes: [{id:"a", x:0, y:0}, {id:"b", x:1, y:0}, {id:"c", x:0, y:1}],
    elements: [{id:"t", node_i:0, node_j:1, node_k:2, conductivity:1, thickness:0.002}],
  };
  const actions: string[] = [];
  effects.recordHistory = () => actions.push("history");
  effects.setStudyKind = kind => actions.push(kind);
  effects.setSelectedVersionId = v => { if (v) actions.push(v); };
  effects.refreshVersions = async () => {};
  effects.fetchModelVersion = async () => ({ version: { ...version, kind:"heat_plane_triangle_2d", payload } });
  assert.deepEqual(await openPersistedWorkbenchVersionById(id, effects), { ok:true });
  assert.deepEqual(actions, ["history", "heat_plane_triangle_2d", id]);

  actions.length = 0;
  effects.fetchModelVersion = async () => ({ version: { ...version, kind:"heat_plane_quad_2d",
    payload:{ ...payload, kind:"heat_plane_triangle_2d" } } });
  assert.equal((await openPersistedWorkbenchVersionById(id, effects)).ok, false);
  assert.deepEqual(actions, []);
});

test("invalid heat interfaces in an inactive version fail before project creation", async () => {
  const { effects, bundle, state, file } = modelImportFixture(async () => {});
  let creations = 0;
  effects.createProject = async () => { creations++; throw Error("unexpected write"); };
  const first = bundle.model_versions[0];
  first.payload = { ...first.payload, contact_interfaces: [{ id:"broken" }] };
  await importWorkbenchProjectBundle(file, effects);
  assert.match(state.messages.at(-1) ?? "", /contact_interfaces/);
  assert.equal(creations, 0);
  assert.equal(state.selectedProjectId, "existing-project");
  assert.ok(state.alerts.some(alert => alert.id === "project-import-error"));
});

test("persisted version loading remains awaitable across a React transition", async () => {
  let release!: () => void;
  let settled = false;
  let selectedVersionId: string | null = null;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const state = { selectedProjectId: null as string | null, messages: [] as string[], alerts: [] as Array<{ id: string; message: string }> };
  const effects = importEffects(state);
  effects.startTransition = (callback) => callback();
  effects.fetchModelVersion = async () => {
    await gate;
    return {
      version: {
        inserted_at: "2026-08-28T00:00:00.000Z",
        kind: "truss_2d",
        model_id: "model-a",
        model_schema_version: "kyuubiki.model/v1",
        name: "Version A",
        payload: {
          kind: "truss_2d",
          name: "Version A",
          material: "steel",
          youngs_modulus_gpa: 210,
          nodes: [
            { id: "node-1", x: 0, y: 0, fix_x: true, fix_y: true },
            { id: "node-2", x: 1, y: 0 },
          ],
          elements: [{
            id: "element-1",
            node_i: 0,
            node_j: 1,
            area: 0.01,
            youngs_modulus: 210e9,
            material_id: "mat-1",
          }],
          materials: [{ id: "mat-1", name: "Steel", youngs_modulus: 210e9, poisson_ratio: 0.3 }],
        },
        project_id: "project-a",
        updated_at: "2026-08-28T00:00:00.000Z",
        version_id: "version-a",
        version_number: 1,
      },
    };
  };
  effects.setSelectedVersionId = (versionId) => { selectedVersionId = versionId; };
  const operation = openPersistedWorkbenchVersionById("version-a", effects);
  void operation.then(() => { settled = true; });

  await Promise.resolve();
  assert.equal(settled, false);
  release();
  assert.deepEqual(await operation, { ok: true });
  assert.equal(selectedVersionId, "version-a");
});

for (const source of ["model", "version"]) {
for (const navigation of ["stay", "switch", "away-and-back", "new-intent"]) {
  test(`persisted ${source} completion checks context after version refresh: ${navigation}`, async () => {
    const state = { selectedProjectId: "project-a" as string | null, messages: [] as string[],
      alerts: [] as Array<{ id: string; message: string }> };
    const effects = importEffects(state);
    const record = {
      project_id: "project-a", model_id: "model-a", version_id: "version-a", version_number: 1,
      name: "Loaded model", kind: "truss_2d", model_schema_version: "kyuubiki.model/v1",
      inserted_at: "2026-09-07T00:00:00.000Z", updated_at: "2026-09-07T00:00:00.000Z",
      payload: { kind: "truss_2d", name: "Loaded model", youngs_modulus_gpa: 210,
        nodes: [{ id: "n1", x: 0, y: 0 }, { id: "n2", x: 1, y: 0 }],
        elements: [{ id: "e1", node_i: 0, node_j: 1, area: 0.01, youngs_modulus: 210e9 }] },
    };
    const selection = { projectId: "project-a", modelId: "model-a", versionId: "version-a" };
    effects.fetchModelVersion = async () => ({ version: record });
    effects.fetchModel = async () => ({ model: { ...record, latest_version_id: "version-a" } });
    effects.refreshVersions = async () => {
      effects.projectContext.update(selection);
      if (navigation === "stay") return;
      if (navigation === "new-intent") effects.projectContext.begin();
      else effects.projectContext.update({ projectId: "project-b", modelId: null, versionId: null });
      if (navigation === "away-and-back") effects.projectContext.update(selection);
      effects.setMessage("Newer operation");
    };
    const result = await (source === "model" ? openPersistedWorkbenchModel(record, effects)
      : openPersistedWorkbenchVersionById("version-a", effects));
    assert.equal(result.ok, navigation === "stay");
    if (!result.ok) {
      assert.match(result.error.message, /WORKBENCH_CONTEXT_CHANGED/u);
      assert.equal(state.messages.at(-1), "Newer operation");
    }
    assert.deepEqual(state.alerts, [], "a superseded completion must not create a current-workspace error");
  });
}
}

for (const scopeChange of ["source", "unreadable", "feedback"] as const) for (const failed of [false, true]) {
  test(`linked version scope ${scopeChange} suppresses late ${failed ? "failure" : "payload"} before any workspace application`, async () => {
    const state = { selectedProjectId: "project-a" as string | null, messages: [] as string[], alerts: [] as Array<{ id: string; message: string }> };
    const effects = importEffects(state);
    let sourceCurrent = true, feedbackCurrent = true, release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    effects.fetchModelVersion = async () => { await gate; if (failed) throw new Error("old read failed"); return { version: {} }; };
    effects.recordHistory = () => assert.fail("obsolete read cannot create an undo entry");
    effects.resetActiveResult = () => assert.fail("obsolete read cannot clear the live preview");
    effects.refreshVersions = async () => assert.fail("obsolete read cannot start a version-list read");
    const pending = openPersistedWorkbenchVersionById("version-a", effects, () => assert.fail("obsolete scope must be rejected before validation"), {
      isCurrent: () => { if (!sourceCurrent && scopeChange === "unreadable") throw new Error("scope unreadable"); return sourceCurrent; },
      ownsFeedback: () => feedbackCurrent,
      onApplied: () => assert.fail("obsolete scope cannot be applied"),
    });
    if (scopeChange === "feedback") feedbackCurrent = false;
    else sourceCurrent = false;
    release();
    assert.equal((await pending).ok, false);
    assert.deepEqual(state.messages, []);
    assert.deepEqual(state.alerts, []);
    assert.equal(state.selectedProjectId, "project-a");
  });
}
