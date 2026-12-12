import assert from "node:assert/strict";
import { test } from "node:test";
import { runPanelLese } from "./workbench-panel-leselang.shared.mjs";
import { runPython } from "./workbench-pwdt-script.shared.mjs";
import { usingWorkbench, invoke, openWorkbench, openSavedModels, exportProject, installProjectWorkbenchTestHooks } from "./workbench-ui-project-fixture.shared.mjs";

installProjectWorkbenchTestHooks();
const all = { kind: "all" };
const field = (page, name) => page.locator(`[data-model-batch="${name}"]`);
const inspect = (page, query = all) => invoke(page, "state/inspectModelBatch", { query });
const apply = (page, operation, query = all) => invoke(page, "state/applyModelBatch", { query, operation });

async function openSets(page) {
  await page.evaluate(() => window.__kyuubikiPwdt.openSidebar("model"));
  await page.locator('.panel-tab[data-workbench-model-tab="tree"]').click();
  const toggle = page.locator("[data-selection-toggle]");
  await toggle.waitFor({ state: "visible", timeout: 6000 });
  if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
}

const setField = (page, key) => page.locator("[data-selection-" + key + "]");
const named = name => ({ kind: "set", name });

test("Named sets: save from tree, reopen, recall through Leselang and load the same 3D nodes", { timeout: 120_000 }, async () => {
  await usingWorkbench(async (page, library) => {
    await openWorkbench(page);
    await invoke(page, "settings/patch", { language: "zh" });
    await invoke(page, "state/replaceTruss3dModel", modelFixture());
    await openSets(page);
    await page.locator('[data-model-tree-node="1"]').click();
    await page.locator('[data-model-tree-node="3"]').click({ modifiers: ["Shift"] });
    await setField(page, "name").fill("受力端");
    await setField(page, "save").click();
    const original = await savedPayload(page, library, "load-targets");
    assert.deepEqual(original.selection_sets.entries, [
      { name: "受力端", kind: "node", ids: ["node-1", "node-2", "node-3"], missing: 0 },
    ]);
    await openWorkbench(page);
    await openSavedModels(page);
    await page.locator("button.history-item").filter({ hasText: "load-targets" }).first().click();
    await page.waitForFunction(() => window.__kyuubikiPwdt.state().studyKind === "truss_3d", null, { timeout: 5000 });
    await openSets(page);
    await setField(page, "list").selectOption("受力端");
    const controls = await page.evaluateHandle(() => window.__kyuubikiSelectionSetLeseControls("受力端"));
    try {
      if (process.env.KYUUBIKI_LESELANG_ROOT) {
        const receipt = await runPanelLese(page, process.env.KYUUBIKI_LESELANG_ROOT, "recall-selection-set.lese",
          null, undefined, controls);
        assert.equal(receipt.clicks, 1);
        assert.deepEqual(JSON.parse(receipt.value), { name: "受力端", kind: "node", count: 3, missing: 0, selected: true });
      } else {
        await controls.evaluate(c => c.recall_set.click({ commit: callback => callback() }));
        assert.equal(JSON.parse(await controls.evaluate(c => c.set_report.read().value)).selected, true);
      }
    } finally { await controls.dispose(); }
    assert.deepEqual(await page.evaluate(() => window.__kyuubikiPwdt.state().selectedTruss3dNodeIndices), [1, 2, 3]);
    assert.equal(await page.locator('[data-model-tree-node][aria-pressed="true"]').count(), 3);
    if (process.env.KYUUBIKI_SETS_SCREENSHOT) {
      await page.mouse.move(0, 0);
      await page.screenshot({ path: process.env.KYUUBIKI_SETS_SCREENSHOT, animations: "disabled" });
    }
    await page.locator("[data-hierarchy-clear]").click();
    await openBatch(page);
    await field(page, "invert").check();
    await field(page, "query").selectOption("set:受力端");
    assert.equal(await field(page, "invert").isChecked(), false);
    await field(page, "operation").selectOption("loads");
    await field(page, "distribution").selectOption("total");
    await field(page, "vector-y").fill("-120");
    await field(page, "apply").click();
    const result = await savedPayload(page, library, "loaded");
    assert.deepEqual(result.nodes.map(node => node.load_y), [0, -40, -40, -40, 0, 0]);
    assert.deepEqual(result.selection_sets, original.selection_sets);
  });
});

test("Named sets: exact members, section assignment, rename and delete leave neighbours intact", { timeout: 90_000 }, async () => {
  await usingWorkbench(async (page, library) => {
    await openWorkbench(page);
    await invoke(page, "state/replaceFrameModel", modelFixture(false, true));
    await invoke(page, "selection/saveSet", { name: "Columns", kind: "member", ids: ["member-3", "member-1"] });
    await openSets(page);
    await setField(page, "list").selectOption("Columns");
    await page.locator("[data-hierarchy-search]").fill("member-0");
    await setField(page, "recall").click();
    assert.equal(await page.locator("[data-hierarchy-search]").inputValue(), "");
    assert.equal((await invoke(page, "selection/inspectSet", { name: "Columns" })).selected, true);
    await page.locator('[data-model-inspect="section"]').click();
    await profile(page).selectOption("round");
    await sectionName(page).fill("D60");
    await applyProfile(page).click();
    const saved = await savedPayload(page, library, "columns");
    assert.deepEqual(saved.section_library.assets[0].member_ids, ["member-3", "member-1"]);
    await openSets(page);
    await setField(page, "list").selectOption("Columns");
    await setField(page, "name").fill("Posts");
    await setField(page, "rename").click();
    await assert.rejects(inspect(page, named("Posts")), /node_set_required/);
    if (process.env.KYUUBIKI_PANEL_WASM_PYTHON === "1") {
      await runPython(page, "apply-member-set.py", "verified-member-set:");
    } else await apply(page, { kind: "members", scope: "selected", area: 0.022 }, named("Posts"));
    const changed = await savedPayload(page, library, "posts");
    assert.deepEqual(changed.elements.map(e => e.area), [0.01, 0.022, 0.01, 0.022, 0.01]);
    assert.deepEqual(changed.section_library.assets[0].member_ids, []);
    await openSets(page);
    await setField(page, "list").selectOption("Posts");
    await setField(page, "delete").click();
    assert.equal((await invoke(page, "selection/listSets")).sets.length, 1);
    await setField(page, "confirm").click();
    assert.deepEqual((await invoke(page, "selection/listSets")).sets, []);
    await invoke(page, "history/undo");
    assert.equal((await invoke(page, "selection/listSets")).sets[0].name, "Posts");
  });
});

test("Named sets: reject partial load redistribution and stale selection commands; undo or explicitly repair", { timeout: 90_000 }, async () => {
  await usingWorkbench(async page => {
    await openWorkbench(page);
    await invoke(page, "state/replaceTruss3dModel", modelFixture());
    const name = "Loaded";
    await invoke(page, "selection/saveSet", { name, kind: "node", ids: ["node-2", "node-4"] });
    const preview = await invoke(page, "selection/inspectSet", { name });
    await invoke(page, "selection/saveSet", { name, replace: true, kind: "node", ids: ["node-4", "node-2"] });
    const stale = { token: preview.token, query: named(name) };
    await assert.rejects(invoke(page, "state/inspectModelBatch", stale), /stale_model/);
    await assert.rejects(invoke(page, "selection/query3d", stale), /stale_model/);
    await assert.rejects(invoke(page, "state/applyModelBatch", {
      ...stale, operation: { kind: "supports", axes: ["y"], fixed: true },
    }), /stale_model/);
    const { token } = await invoke(page, "selection/inspectSet", { name });
    await apply(page, { kind: "delete", confirmDelete: true }, { kind: "indices", indices: [2] });
    await assert.rejects(invoke(page, "selection/recallSet", { name, token }), /stale_model/);
    await assert.rejects(apply(page, { kind: "loads", loads: { x: 0, y: -20, z: 0 }, distribution: "total" }, named(name)), /incomplete/);
    await invoke(page, "history/undo");
    assert.equal((await inspect(page, named(name))).nodes, 2);
    await invoke(page, "history/redo");
    await openSets(page);
    await setField(page, "list").selectOption(name);
    assert.ok(await setField(page, "recall").isDisabled());
    await invoke(page, "selection/set3d", { nodeIndices: [1, 3], anchorNodeIndex: 1 });
    await setField(page, "replace").click();
    await setField(page, "confirm").click();
    assert.equal((await inspect(page, named(name))).nodes, 2);
    const receipt = await apply(page, { kind: "supports", axes: ["y"], fixed: true }, named(name));
    assert.equal(receipt.selectedNodes, 2);
  });
});

function modelFixture(spatial = true, frame = false) {
  return {
    ...(frame ? { materials: [
      { id: "aluminium", name: "Aluminium", youngs_modulus: 70e9 },
      { id: "steel", name: "Steel", youngs_modulus: 210e9 },
    ] } : {}),
    nodes: Array.from({ length: 6 }, (_, index) => ({
      id: `node-${index}`, x: index, y: 0, fix_x: index === 0, fix_y: index === 0, load_x: 0, load_y: 0,
      ...(spatial ? { z: 0, fix_z: index === 0, load_z: 0 } : {}),
      ...(frame ? { fix_rz: index === 0, moment_z: 0 } : {}),
    })),
    elements: Array.from({ length: 5 }, (_, index) => ({
      id: `member-${index}`, node_i: index, node_j: index + 1, area: 0.01, youngs_modulus: 70e9,
      ...(frame ? { moment_of_inertia: 0.001, section_modulus: 0.01 } : {}),
    })),
  };
}

async function openBatch(page) {
  await page.evaluate(() => window.__kyuubikiPwdt.openSidebar("model"));
  await page.evaluate(() => window.__kyuubikiPwdt.openTabs({ modelTab: "tools", modelToolsPage: "studio" }));
  await field(page, "toggle").click();
  await field(page, "editor").waitFor({ state: "visible" });
}

async function savedPayload(page, library, name) {
  await page.evaluate((name) => window.__kyuubikiPwdt.saveModel({ name, saveAs: true }), name);
  return library.versions.at(-1).payload;
}

test("Workbench batch UI and PWDT share atomic array, loads, deletion and undo/redo", { timeout: 120_000 }, async () => {
  await usingWorkbench(async (page, library) => {
    await openWorkbench(page);
    await invoke(page, "state/replaceTruss3dModel", modelFixture());
    await invoke(page, "selection/set3d", { nodeIndices: [1, 2], anchorNodeIndex: 1 });
    await openBatch(page);
    assert.equal((await inspect(page, { kind: "current" })).nodes, 2);
    await field(page, "query").selectOption("indices");
    await field(page, "indices").fill("1-2");
    await field(page, "operation").selectOption("array");
    await field(page, "vector-y").fill("2");
    await field(page, "copies").fill("3");
    assert.match(await field(page, "preview").innerText(), /\+Nodes: 6/);
    await field(page, "apply").click();
    await page.waitForFunction(() => window.__kyuubikiPwdt.state().selectedTruss3dNodeIndices.length === 6);
    assert.equal((await inspect(page)).nodes, 12);
    assert.equal((await inspect(page)).internalMembers, 8);
    await invoke(page, "history/undo");
    assert.equal((await inspect(page)).nodes, 6);
    assert.deepEqual(await page.evaluate(() => window.__kyuubikiPwdt.state().selectedTruss3dNodeIndices), [1, 2]);
    await invoke(page, "history/redo");
    assert.equal((await inspect(page)).nodes, 12);
    assert.deepEqual(await page.evaluate(() => window.__kyuubikiPwdt.state().selectedTruss3dNodeIndices), [6, 7, 8, 9, 10, 11]);

    await field(page, "query").selectOption("all");
    await field(page, "operation").selectOption("align");
    await field(page, "align-axis").selectOption("z");
    await field(page, "coordinate").fill("2");
    await field(page, "apply").click();
    assert.equal((await inspect(page, { kind: "range", axis: "z", min: 2, max: 2 })).nodes, 12);
    await field(page, "operation").selectOption("loads");
    await field(page, "distribution").selectOption("total");
    await field(page, "vector-y").fill("-120");
    await field(page, "apply").click();
    await apply(page, { kind: "members", scope: "internal", area: 0.05 });
    await field(page, "query").selectOption("indices");
    await field(page, "indices").fill("5");
    await field(page, "operation").selectOption("supports");
    await field(page, "support-y").uncheck();
    await field(page, "support-z").check();
    await field(page, "apply").click();
    const saved = await savedPayload(page, library, "batch-3d");
    assert.equal(saved.nodes.length, 12);
    assert.equal(saved.nodes.reduce((sum, node) => sum + node.load_y, 0), -120);
    assert.ok(saved.elements.every((member) => member.area === 0.05));
    assert.deepEqual(saved.elements.slice(5).map((member) => [member.node_i, member.node_j]), [[6, 7], [8, 9], [10, 11]]);
    assert.equal(saved.nodes[6].fix_x, false, "new copies must not inherit supports by default");
    assert.equal(saved.nodes[5].fix_z, true);
    assert.equal(saved.nodes[5].fix_y, false);

    await field(page, "operation").selectOption("delete");
    await field(page, "indices").fill("6-11");
    assert.equal(await field(page, "apply").isDisabled(), true);
    await field(page, "confirm-delete").check();
    await apply(page, { kind: "translate", offset: { x: 0, y: 1, z: 0 } });
    assert.equal(await field(page, "apply").isDisabled(), true, "changing the model invalidates delete consent");
    await field(page, "confirm-delete").check();
    await field(page, "apply").click();
    await page.waitForFunction(() => window.__kyuubikiPwdt.state().selectedTruss3dNodeIndices.length === 0);
    assert.equal((await inspect(page)).nodes, 6);
    assert.equal((await inspect(page)).internalMembers, 5);
    await invoke(page, "history/undo");
    assert.equal((await inspect(page)).nodes, 12);
    await invoke(page, "history/redo");
    assert.equal((await inspect(page)).nodes, 6);

    await assert.rejects(() => apply(page, { kind: "delete", confirmDelete: false }), /confirmation_required/);
    await assert.rejects(() => apply(page, { kind: "array", copies: 1001, offset: { x: 1, y: 0 } }), /invalid_copies/);
    assert.equal((await inspect(page)).nodes, 6);
    await invoke(page, "history/undo");
    assert.equal((await inspect(page)).nodes, 12, "invalid requests cannot consume undo checkpoints");
    if (process.env.KYUUBIKI_BATCH_SCREENSHOT) {
      await field(page, "operation").selectOption("array");
      await page.screenshot({ path: process.env.KYUUBIKI_BATCH_SCREENSHOT });
    }
  });
});

const geometryField = (page, name) => page.locator(`[data-model-geometry-batch] [data-model-field="${name}"]`);
const applyGeometry = page => page.locator("[data-model-apply-geometry]");

async function openGeometry(page, kind, start, end) {
  await page.evaluate(() => window.__kyuubikiPwdt.openSidebar("model"));
  await page.locator('.panel-tab[data-workbench-model-tab="tree"]').click();
  await page.locator(`[data-model-tree-${kind}="${start}"]`).click();
  await page.locator(`[data-model-tree-${kind}="${end}"]`).click({ modifiers: ["Shift"] });
  await page.locator('[data-model-inspect="geometry"]').click({ timeout: 5000 });
  await page.waitForFunction(() => document.activeElement?.matches("[data-model-geometry-batch] input"),
    null, { timeout: 5000 });
}

test("Hierarchy frame sections keep mixed values and commit only specified properties as one edit", { timeout: 90_000 }, async () => {
  await usingWorkbench(async (page, library) => {
    await openWorkbench(page);
    const frame = modelFixture(false, true);
    // Two columns and a segmented lintel, with different cross sections along the span.
    const corners = [[0, 0], [0, 3], [2, 3], [4, 3], [6, 3], [6, 0]];
    frame.nodes.forEach((node, i) => { [node.x, node.y] = corners[i]; });
    await invoke(page, "settings/patch", { language: "zh" });
    frame.elements[2].area = 0.02;
    frame.elements[1].section_modulus = 0.04;
    await invoke(page, "state/replaceFrameModel", frame);
    const original = await savedPayload(page, library, "frame-original");
    await openGeometry(page, "member", 1, 2);
    const area = geometryField(page, "area");
    const inertia = geometryField(page, "moment_of_inertia");
    assert.equal(await area.inputValue(), "");
    assert.equal(await area.getAttribute("placeholder"), "0.01 … 0.02");
    assert.equal(await applyGeometry(page).isDisabled(), true);
    await area.fill("0.03");
    await inertia.fill("-1");
    assert.ok(await applyGeometry(page).isDisabled());
    await inertia.fill("1e500");
    assert.ok(await applyGeometry(page).isDisabled());
    await inertia.fill("8e-6");
    assert.ok(await applyGeometry(page).isEnabled());
    await page.locator('[data-model-tree-member="3"]').click();
    await page.locator('[data-model-tree-member="4"]').click({ modifiers: ["Shift"] });
    assert.equal(await area.inputValue(), "");
    assert.ok(await applyGeometry(page).isDisabled());
    await openGeometry(page, "member", 1, 2);
    await area.fill("0.03");
    await inertia.fill("8e-6");
    if (process.env.KYUUBIKI_SECTION_SCREENSHOT) {
      await page.mouse.move(0, 0);
      await page.screenshot({ path: process.env.KYUUBIKI_SECTION_SCREENSHOT, animations: "disabled" });
    }
    await applyGeometry(page).click();
    assert.equal(await area.inputValue(), "");
    assert.equal(await area.getAttribute("placeholder"), "0.03");
    const edited = await savedPayload(page, library, "frame-edited");
    assert.deepEqual(edited.elements, original.elements.map((e, i) =>
      [1, 2].includes(i) ? { ...e, area: 0.03, moment_of_inertia: 8e-6 } : e));
    await invoke(page, "history/undo");
    assert.deepEqual((await savedPayload(page, library, "frame-undo")).elements, original.elements);
    await invoke(page, "history/redo");
    assert.deepEqual((await savedPayload(page, library, "frame-redo")).elements, edited.elements);
  });
});

for (const space of [false, true]) {
  test(`Hierarchy ${space ? "3D" : "2D"} node geometry rejects collapsed neighbors and preserves a range across edits`,
    { timeout: 90_000 }, async () => {
      await usingWorkbench(async (page, library) => {
        await openWorkbench(page);
        await invoke(page, space ? "state/replaceTruss3dModel" : "state/replaceTruss2dModel", modelFixture(space));
        const original = await savedPayload(page, library, "nodes-original");
        await openGeometry(page, "node", 1, 2);
        const x = geometryField(page, "x");
        assert.equal(await geometryField(page, "z").count(), space ? 1 : 0);
        await x.fill("-1");
        await applyGeometry(page).click();
        await page.locator('[data-model-geometry-batch] [role="alert"]').waitFor({ timeout: 5000 });
        assert.ok(await applyGeometry(page).isDisabled());
        await x.fill("0.5");
        if (space) await geometryField(page, "z").fill("-0.1");
        await applyGeometry(page).click();
        await page.locator('[data-model-batch-mode="align"]').click({ timeout: 5000 });
        assert.equal(await x.getAttribute("placeholder"), "1.5 … 2.5");
        await geometryField(page, "y").fill("1e-500");
        assert.ok(await applyGeometry(page).isDisabled());
        await geometryField(page, "y").fill("1.25");
        await applyGeometry(page).click();
        const saved = await savedPayload(page, library, "nodes-edited");
        assert.deepEqual(saved.nodes, original.nodes.map((node, i) => [1, 2].includes(i)
          ? { ...node, x: i + 0.5, y: 1.25, ...(space ? { z: -0.1 } : {}) } : node));
        assert.deepEqual(saved.elements, original.elements);
        await invoke(page, "history/undo");
        await invoke(page, "history/undo");
        assert.deepEqual((await savedPayload(page, library, "nodes-undo")).nodes, original.nodes);
      });
    });
}

test("Workbench batch UI supports planar studies and guards unsupported study kinds", { timeout: 120_000 }, async () => {
  await usingWorkbench(async (page, library) => {
    await openWorkbench(page);
    for (const frame of [false, true]) {
      await invoke(page, frame ? "state/replaceFrameModel" : "state/replaceTruss2dModel", modelFixture(false, frame));
      await openBatch(page);
      await field(page, "query").selectOption("range");
      await field(page, "min").fill("1");
      await field(page, "max").fill("3");
      await field(page, "vector-y").fill("2");
      await field(page, "apply").click();
      await field(page, "status").waitFor({ state: "visible" });
      assert.equal((await inspect(page, { kind: "range", axis: "y", min: 2, max: 2 })).nodes, 3);
      assert.equal(await field(page, "vector-z").count(), 0);
      await assert.rejects(() => apply(page, { kind: "translate", offset: { x: 0, y: 0, z: 1 } }), /unsupported_axis/);
      if (frame) {
        await apply(page, { kind: "supports", axes: ["rz"], fixed: true });
        await field(page, "query").selectOption("all");
        await field(page, "operation").selectOption("members");
        await field(page, "area").fill("0.02");
        await field(page, "material").selectOption("steel");
        await field(page, "apply").click();
      }
      const saved = await savedPayload(page, library, frame ? "batch-frame" : "batch-truss");
      assert.equal(saved.nodes[2].y, 2);
      assert.equal("z" in saved.nodes[2], false);
      if (frame) {
        assert.ok(saved.nodes.every((node) => node.fix_rz));
        assert.ok(saved.elements.every((member) => member.area === 0.02 && member.youngs_modulus === 210e9));
      }
    }
    await invoke(page, "nav/setStudyKind", { studyKind: "heat_bar_1d" });
    assert.equal(await field(page, "panel").count(), 0);
    await assert.rejects(() => apply(page, { kind: "translate", offset: { x: 1, y: 0 } }), /unsupported_study/);
  });
});

test("Workbench geometry transform UI and PWDT agree on pivots, copying, snapping and recovery", { timeout: 120_000 }, async () => {
  await usingWorkbench(async (page, library) => {
    await openWorkbench(page);
    await invoke(page, "state/replaceTruss3dModel", modelFixture());
    await invoke(page, "selection/set3d", { nodeIndices: [1, 2, 3], anchorNodeIndex: 1 });
    await openBatch(page);
    await field(page, "operation").selectOption("rotate");
    await field(page, "pivot").selectOption("origin");
    await field(page, "angle").fill("90");
    await field(page, "apply").click();
    const rotated = await savedPayload(page, library, "geometry-rotated");
    assert.deepEqual(rotated.nodes.slice(1, 4).map((node) => [node.x, node.y, node.z]), [[0, 1, 0], [0, 2, 0], [0, 3, 0]]);
    assert.equal(rotated.nodes[4].x, 4);
    await invoke(page, "history/undo");

    await field(page, "operation").selectOption("scale");
    await field(page, "pivot").selectOption("point");
    await field(page, "pivot-x").fill("1");
    await field(page, "factor-x").fill("2");
    await field(page, "apply").click();
    const scaled = await savedPayload(page, library, "geometry-scaled");
    assert.deepEqual(scaled.nodes.slice(1, 4).map((node) => node.x), [1, 3, 5]);
    assert.ok(scaled.elements.every((member) => member.area === 0.01));
    await invoke(page, "history/undo");

    await field(page, "operation").selectOption("mirror");
    await field(page, "pivot-x").fill("-1.1");
    await field(page, "create-copy").check();
    assert.match(await field(page, "preview").innerText(), /\+Nodes: 3/);
    await field(page, "apply").click();
    await page.waitForFunction(() => window.__kyuubikiPwdt.state().selectedTruss3dNodeIndices[0] === 6);
    const mirrored = await savedPayload(page, library, "geometry-mirrored");
    assert.equal(mirrored.nodes.length, 9);
    assert.deepEqual(mirrored.elements.slice(5).map((member) => [member.node_i, member.node_j]), [[6, 7], [7, 8]]);
    assert.equal(mirrored.nodes[6].x, -3.2);
    assert.equal(mirrored.nodes[6].fix_x, false);
    assert.deepEqual(mirrored.elements.slice(0, 5).map((member) => member.id), modelFixture().elements.map((member) => member.id));
    await invoke(page, "history/undo");
    assert.equal((await inspect(page)).nodes, 6);
    assert.deepEqual(await page.evaluate(() => window.__kyuubikiPwdt.state().selectedTruss3dNodeIndices), [1, 2, 3]);
    await invoke(page, "history/redo");

    await field(page, "operation").selectOption("snap");
    await field(page, "spacing").fill("2");
    await field(page, "apply").click();
    assert.match(await field(page, "status").innerText(), /degenerate_member/);
    const failed = await savedPayload(page, library, "geometry-rejected");
    assert.deepEqual(failed.nodes, mirrored.nodes);
    await invoke(page, "history/undo");
    assert.equal((await inspect(page)).nodes, 6, "failed snap must not consume an undo checkpoint");
    await invoke(page, "history/redo");
    await field(page, "spacing").fill("1");
    await field(page, "apply").click();
    const snapped = await savedPayload(page, library, "geometry-snapped");
    assert.deepEqual(snapped.nodes.slice(6).map((node) => node.x), [-3, -4, -5]);
    await field(page, "apply").click();
    assert.match(await field(page, "status").innerText(), /No changes/);
    await invoke(page, "history/undo");
    assert.deepEqual((await savedPayload(page, library, "geometry-unsnapped")).nodes, mirrored.nodes);

    await invoke(page, "state/replaceTruss3dModel", modelFixture());
    await apply(page, { kind: "mirror", axis: "x", pivot: { kind: "point", point: { x: -1.1, y: 0, z: 0 } }, copy: true },
      { kind: "indices", indices: [1, 2, 3] });
    await apply(page, { kind: "snap", axes: ["x", "y", "z"], spacing: 1 }, { kind: "current" });
    const scripted = await savedPayload(page, library, "geometry-pwdt");
    assert.deepEqual(scripted.nodes, snapped.nodes);
    assert.deepEqual(scripted.elements, snapped.elements);
    await field(page, "operation").selectOption("rotate");
    await field(page, "create-copy").check();
    await field(page, "panel").evaluate((panel) => {
      const scroller = panel.closest(".panel-scroll-window");
      if (scroller) scroller.scrollTop = 0;
    });
    const applyBounds = await field(page, "apply").boundingBox();
    assert.ok(applyBounds && applyBounds.y + applyBounds.height <= page.viewportSize().height,
      "custom-pivot rotation should keep Apply visible in the standard 1440x1000 workspace");
    if (process.env.KYUUBIKI_TRANSFORM_SCREENSHOT) {
      await page.screenshot({ path: process.env.KYUUBIKI_TRANSFORM_SCREENSHOT });
    }
  });
});

const dimension = (page, axis) => page.locator(`[data-section-dimension="${axis}"]`);
const profile = page => page.locator('[data-model-field="section"]');
const applyProfile = page => page.locator("[data-section-apply]");

async function openProfile(page, start, end) {
  await page.evaluate(() => window.__kyuubikiPwdt.openSidebar("model"));
  await page.locator('.panel-tab[data-workbench-model-tab="tree"]').click();
  await page.locator(`[data-model-tree-member="${start}"]`).click({ timeout: 5000 });
  if (end !== undefined) await page.locator(`[data-model-tree-member="${end}"]`).click({ modifiers: ["Shift"], timeout: 5000 });
  await page.locator('[data-model-inspect="section"]').click({ timeout: 5000 });
  await page.waitForFunction(() => document.activeElement?.matches('[data-model-field="section"]'), null, { timeout: 5000 });
}

function near(actual, expected) {
  assert.ok(Math.abs(actual - expected) <= Math.abs(expected) * 1e-12, `${actual} != ${expected}`);
}

const sectionName = page => page.locator("[data-section-name]");
const detach = page => page.locator("[data-section-detach]");

test("Section library: reopen, update all users from one selection, undo and submit only solver fields", { timeout: 90_000 }, async () => {
  await usingWorkbench(async (page, library) => {
    await openWorkbench(page);
    await invoke(page, "settings/patch", { language: "zh" });
    await invoke(page, "nav/setStudyKind", { studyKind: "thermal_frame_2d" });
    await openProfile(page, 0, 1);
    await profile(page).selectOption("i");
    await sectionName(page).fill("主梁 I160");
    await applyProfile(page).click();
    assert.equal(await profile(page).inputValue(), "asset:1");
    await openProfile(page, 2);
    await profile(page).selectOption("asset:1");
    assert.ok(await dimension(page, "web").evaluate(input => input.readOnly));
    await applyProfile(page).click();
    const original = await savedPayload(page, library, "named-frame");
    const [asset] = original.section_library.assets;
    assert.deepEqual(asset.member_ids, original.elements.map(row => row.id));
    assert.equal(asset.profile.height, 160);
    const bundle = await exportProject(page);
    assert.deepEqual(bundle.workspace_snapshot.section_library, original.section_library);
    assert.deepEqual(bundle.models.find(m => m.name === "named-frame").payload.section_library, original.section_library);

    await openWorkbench(page);
    await openSavedModels(page);
    await page.locator("button.history-item").filter({ hasText: "named-frame" }).first().click();
    await page.waitForFunction(() => window.__kyuubikiPwdt.state().studyKind === "thermal_frame_2d", null, { timeout: 5000 });
    await openProfile(page, 1);
    assert.equal(await sectionName(page).inputValue(), "主梁 I160");
    assert.equal(await dimension(page, "height").inputValue(), "160");
    assert.ok(await applyProfile(page).isDisabled());
    assert.match(await applyProfile(page).innerText(), /3$/);
    assert.equal(await page.locator("[data-section-remove]").count(), 0);
    await dimension(page, "height").fill("180");
    await sectionName(page).fill("主梁 I180");
    if (process.env.KYUUBIKI_SECTION_LIBRARY_SCREENSHOT) {
      await page.mouse.move(0, 0);
      await page.screenshot({ path: process.env.KYUUBIKI_SECTION_LIBRARY_SCREENSHOT, animations: "disabled" });
    }
    await applyProfile(page).click();
    await invoke(page, "history/undo");
    const undone = await savedPayload(page, library, "undone-frame");
    assert.deepEqual(undone.section_library, original.section_library);
    assert.deepEqual(undone.elements, original.elements);
    await invoke(page, "history/redo");
    const changed = await savedPayload(page, library, "changed-frame");
    assert.equal(changed.section_library.assets[0].name, "主梁 I180");
    assert.equal(changed.section_library.assets[0].profile.height, 180);
    assert.equal(original.section_library.assets[0].profile.height, 160);
    for (const row of changed.elements) {
      near(row.area, 2560e-6);
      near(row.section_depth, 0.18);
      near(row.moment_of_inertia, (80 * 180 ** 3 - 74 * 160 ** 3) / 12 * 1e-12);
      near(row.section_modulus, row.moment_of_inertia / 0.09);
    }
    const path = "**/api/v1/fem/thermal-frame-2d/jobs";
    await page.route(path, route => route.fulfill({ status: 422, json: { error: "fixture_stop" } }));
    const request = page.waitForRequest(path, { timeout: 8000 });
    await page.evaluate(() => window.__kyuubikiPwdt.openSidebar("model"));
    await page.evaluate(() => window.__kyuubikiPwdt.openTabs({ modelTab: "tools", modelToolsPage: "study" }));
    await page.locator("[data-workbench-model-study-run]").click();
    const input = (await request).postDataJSON();
    assert.doesNotMatch(JSON.stringify(input), /section_library|主梁|member_ids/);
    // The wire format contains resolved material values, not editor-library IDs.
    assert.deepEqual(input.elements, changed.elements.map(({ material_id, ...element }) => element));
  });
});

test("Section library: detach, manual override, unused deletion and name collisions", { timeout: 90_000 }, async () => {
  await usingWorkbench(async (page, library) => {
    await openWorkbench(page);
    await invoke(page, "state/replaceFrameModel", modelFixture(false, true));
    await openProfile(page, 0, 2);
    await profile(page).selectOption("tube");
    await sectionName(page).fill("Pipe");
    await applyProfile(page).click();
    await openProfile(page, 0);
    await detach(page).click();
    assert.equal(await profile(page).inputValue(), "");
    await profile(page).selectOption("rectangle");
    await sectionName(page).fill(" pipe ");
    assert.ok(await applyProfile(page).isDisabled());
    await openGeometry(page, "member", 1, 2);
    await geometryField(page, "area").fill("0.003");
    await applyGeometry(page).click();
    const independent = await savedPayload(page, library, "independent");
    assert.deepEqual(independent.section_library.assets[0].member_ids, []);
    near(independent.elements[0].area, Math.PI * 0.004 * 0.056);
    near(independent.elements[1].area, 0.003);
    await openProfile(page, 1);
    await profile(page).selectOption("asset:1");
    await page.locator("[data-section-remove]").click();
    const removed = await savedPayload(page, library, "removed");
    assert.ok(!("section_library" in removed));
    assert.deepEqual(removed.elements, independent.elements);
    await page.setViewportSize({ width: 1366, height: 820 });
    await openProfile(page, 0);
    await profile(page).selectOption("rectangle");
    await sectionName(page).fill("长名称".repeat(26));
    await applyProfile(page).click();
    assert.equal(await sectionName(page).inputValue(), "长名称".repeat(26));
    const editor = page.locator("[data-model-section-editor]");
    assert.ok(await editor.evaluate(root => root.scrollWidth <= root.clientWidth + 1));
    await detach(page).scrollIntoViewIfNeeded();
    assert.ok(await detach(page).isVisible());
  });
});

test("Section library: copy from a saved project model without sharing its member IDs or editing its version", { timeout: 90_000 }, async () => {
  await usingWorkbench(async (page, library) => {
    await openWorkbench(page);
    await invoke(page, "nav/setStudyKind", { studyKind: "frame_2d" });
    await openProfile(page, 0);
    await profile(page).selectOption("rectangle");
    await dimension(page, "width").fill("45");
    await sectionName(page).fill("R45");
    await applyProfile(page).click();
    const original = await savedPayload(page, library, "source-model");
    await invoke(page, "nav/setStudyKind", { studyKind: "truss_3d" });
    await openProfile(page, 0, 1);
    const option = profile(page).locator('option[value^="copy:"]').filter({ hasText: "source-model / R45" });
    assert.equal(await option.count(), 1);
    await profile(page).selectOption(await option.getAttribute("value"));
    assert.equal(await dimension(page, "width").inputValue(), "45");
    await dimension(page, "width").fill("50");
    await sectionName(page).fill("R50");
    await applyProfile(page).click();
    const copy = await savedPayload(page, library, "copy-model");
    assert.equal(original.section_library.assets[0].profile.width, 45);
    assert.equal(copy.section_library.assets[0].profile.width, 50);
    assert.deepEqual(copy.section_library.assets[0].member_ids, copy.elements.slice(0, 2).map(row => row.id));
    for (const row of copy.elements.slice(0, 2)) {
      near(row.area, 0.05 * 0.16);
      assert.ok(!("section_modulus" in row));
    }
  });
});

test("Section profiles: a rotated thermal frame survives undo, redo and reopening before submission", { timeout: 90_000 }, async () => {
  await usingWorkbench(async (page, library) => {
    await openWorkbench(page);
    await invoke(page, "settings/patch", { language: "zh" });
    await invoke(page, "nav/setStudyKind", { studyKind: "thermal_frame_2d" });
    const original = await savedPayload(page, library, "untouched-frame");
    await openProfile(page, 0, 1);
    assert.equal(await profile(page).inputValue(), "");
    assert.equal(await applyProfile(page).count(), 0);
    await profile(page).selectOption("i");
    const top = await dimension(page, "web").evaluate(field => field.getBoundingClientRect().top);
    await dimension(page, "web").fill("80");
    assert.equal(await dimension(page, "web").evaluate(field => field.getBoundingClientRect().top), top);
    assert.ok(await applyProfile(page).isDisabled());
    await dimension(page, "web").fill("6");
    await dimension(page, "flange").fill("80");
    assert.ok(await applyProfile(page).isDisabled());
    await dimension(page, "flange").fill("10");
    assert.ok(await applyProfile(page).isEnabled());
    if (process.env.KYUUBIKI_PROFILE_SCREENSHOT) {
      await page.mouse.move(0, 0);
      await page.screenshot({ path: process.env.KYUUBIKI_PROFILE_SCREENSHOT, animations: "disabled" });
    }
    await page.locator('[data-section-rotation="90"]').click();
    await applyProfile(page).click();
    assert.equal(await profile(page).inputValue(), "");
    assert.equal(await page.locator('[data-section-value="section_depth"]').getAttribute("title"), "0.08");
    const saved = await savedPayload(page, library, "rotated-section");
    function verify(elements) {
      for (const row of elements.slice(0, 2)) {
        near(row.area, 2440e-6);
        near(row.moment_of_inertia, (20 * 80 ** 3 + 140 * 6 ** 3) / 12 * 1e-12);
        near(row.section_modulus, row.moment_of_inertia / 0.04);
        near(row.section_depth, 0.08);
      }
      assert.equal(elements[2].area, original.elements[2].area);
    }
    verify(saved.elements);
    assert.deepEqual(saved.elements[2], original.elements[2]);
    assert.deepEqual(saved.nodes, original.nodes);
    await invoke(page, "history/undo");
    assert.deepEqual((await savedPayload(page, library, "before-section")).elements, original.elements);
    await invoke(page, "history/redo");
    assert.deepEqual((await savedPayload(page, library, "after-section")).elements, saved.elements);
    await openWorkbench(page);
    await openSavedModels(page);
    await page.locator("button.history-item").filter({ hasText: "after-section" }).first().click();
    await page.waitForFunction(() => window.__kyuubikiPwdt.state().studyKind === "thermal_frame_2d", null, { timeout: 5000 });
    const path = "**/api/v1/fem/thermal-frame-2d/jobs";
    await page.route(path, route => route.fulfill({ status: 422, json: { error: "fixture_stop" } }));
    const request = page.waitForRequest(path, { timeout: 8000 });
    await page.evaluate(() => window.__kyuubikiPwdt.openSidebar("model"));
    await page.evaluate(() => window.__kyuubikiPwdt.openTabs({ modelTab: "tools", modelToolsPage: "study" }));
    await page.locator("[data-workbench-model-study-run]").click();
    const input = (await request).postDataJSON();
    verify(input.elements);
    assert.equal(input.elements[0].thermal_expansion, original.elements[0].thermal_expansion);
    assert.equal(input.elements[0].temperature_gradient_y, original.elements[0].temperature_gradient_y);
  });
});

test("Section profiles: tube wall, selection and truss-only properties", { timeout: 90_000 }, async () => {
  await usingWorkbench(async (page, library) => {
    await openWorkbench(page);
    await invoke(page, "state/replaceTruss3dModel", modelFixture());
    await openProfile(page, 0, 1);
    await profile(page).selectOption("tube");
    await dimension(page, "diameter").fill("50");
    await dimension(page, "wall").fill("25");
    assert.ok(await applyProfile(page).isDisabled());
    await dimension(page, "wall").fill("5");
    await openProfile(page, 2, 3);
    assert.equal(await profile(page).inputValue(), "");
    assert.equal(await applyProfile(page).count(), 0);
    await profile(page).selectOption("tube");
    await dimension(page, "diameter").fill("50");
    await dimension(page, "wall").fill("5");
    assert.equal(await page.locator("[data-section-value]").count(), 1);
    await applyProfile(page).click();
    const saved = await savedPayload(page, library, "tube");
    saved.elements.forEach((element, i) => {
      near(element.area, i === 2 || i === 3 ? Math.PI * 225e-6 : 0.01);
      assert.ok(!("section_modulus" in element || "moment_of_inertia" in element || "section_depth" in element));
    });
  });
});

for (const kind of ["truss_2d", "thermal_truss_2d", "thermal_truss_3d", "frame_2d", "beam_1d", "thermal_beam_1d"]) {
  test(`Section profiles: single member in ${kind} gets only supported properties`, { timeout: 90_000 }, async () => {
    await usingWorkbench(async (page, library) => {
      await openWorkbench(page);
      await invoke(page, "nav/setStudyKind", { studyKind: kind });
      const original = await savedPayload(page, library, "unmodified");
      await openProfile(page, 0);
      await profile(page).selectOption("round");
      await dimension(page, "diameter").fill("100");
      await applyProfile(page).click();
      const saved = await savedPayload(page, library, "round");
      const first = saved.elements[0];
      assert.deepEqual(Object.keys(first).sort(), Object.keys(original.elements[0]).sort());
      if (!kind.includes("beam")) near(first.area, Math.PI * 0.05 ** 2);
      if (!kind.includes("truss")) {
        near(first.moment_of_inertia, Math.PI * 0.05 ** 4 / 4);
        near(first.section_modulus, Math.PI * 0.05 ** 3 / 4);
      }
      if (kind === "thermal_beam_1d") near(first.section_depth, 0.1);
      assert.deepEqual(saved.elements.slice(1), original.elements.slice(1));
      await openProfile(page, 0);
      await profile(page).selectOption("round");
      await dimension(page, "diameter").fill("100");
      assert.ok(await applyProfile(page).isDisabled());
      await sectionName(page).fill("D100");
      await applyProfile(page).click();
      const named = await savedPayload(page, library, "saved-D100");
      assert.deepEqual(named.elements, saved.elements);
      assert.deepEqual(named.section_library.assets[0].member_ids, [first.id]);
      await openWorkbench(page);
      await openSavedModels(page);
      await page.locator("button.history-item").filter({ hasText: "saved-D100" }).first().click();
      await page.waitForFunction(k => window.__kyuubikiPwdt.state().studyKind === k, kind, { timeout: 5000 });
      await openProfile(page, 0);
      assert.equal(await sectionName(page).inputValue(), "D100");
      assert.equal(await dimension(page, "diameter").inputValue(), "100");
    });
  });
}
