import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { usingWorkbench, invoke, openWorkbench, openSavedModels, installProjectWorkbenchTestHooks } from "./workbench-ui-project-fixture.shared.mjs";
import { ROOT } from "./workbench-ui-isolated.shared.mjs";
import { installProjectionSolver } from "./workbench-ui-pwdt-projection-fixture.shared.mjs";

installProjectWorkbenchTestHooks();
const materialPage = (page, name) => page.locator(`[data-workbench-material-page="${name}"]`);
const materialControl = (page, name) => page.locator(`[data-workbench-material-control="${name}"]`);
const materialMenu = page => page.locator('[data-action-menu="material"] > summary');
const auditPage = (page, name) => page.locator(`[data-workbench-audit-page="${name}"]`);
const auditAction = (page, name) => page.locator(`[data-workbench-audit-action="${name}"]`);
const auditFilter = (page, name) => page.locator(`[data-workbench-audit-filter="${name}"]`);

function materialModel(count = 1) {
  return {
    nodes: [
      { id: "node-0", x: 0, y: 0, z: 0, fix_x: true, fix_y: true, fix_z: true, load_x: 0, load_y: 0, load_z: 0 },
      { id: "node-1", x: 1, y: 0, z: 0, fix_x: false, fix_y: true, fix_z: true, load_x: 10, load_y: 0, load_z: 0 },
    ],
    elements: [{ id: "member-0", node_i: 0, node_j: 1, area: 0.01, youngs_modulus: 70e9, material_id: "sample-0" }],
    materials: Array.from({ length: count }, (_, i) => ({ id: `sample-${i}`, name: `Research material ${i}`, youngs_modulus: 70e9 })),
  };
}

async function openMaterials(page, count = 1, model = materialModel(count)) {
  await openWorkbench(page);
  await invoke(page, "state/replaceTruss3dModel", model);
  await page.evaluate(() => window.__kyuubikiPwdt.openSidebar("model"));
  await page.evaluate(() => window.__kyuubikiPwdt.openTabs({ modelTab: "tools", modelToolsPage: "materials" }));
  await page.locator('[data-workbench-materials="panel"]').waitFor();
  // The replacement action resolves solver input, so populate the authoring library through its import UI.
  await materialPage(page, "add").click();
  await materialControl(page, "import").setInputFiles({ name: "materials.json", mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(materialModel(count).materials)) });
  await page.locator('[data-workbench-material-id="sample-0"]').click();
  await materialMenu(page).click();
  await materialControl(page, "apply-all").click();
  await materialPage(page, "browse").click();
}

async function savePayload(page, library) {
  await page.evaluate(() => window.__kyuubikiPwdt.saveModel({ name: "compact-panel-model", saveAs: true }));
  return library.versions.at(-1).payload;
}

const tree = (page, kind, index) => page.locator(`[data-model-tree-${kind}="${index}"]`);
const property = (page, field) => page.locator(`[data-model-field="${field}"]`);
const studioAction = (page, name) => page.locator(`[data-model-action="${name}"]`);
async function showStudio(page) {
  await page.evaluate(() => window.__kyuubikiPwdt.openTabs({ modelTab: "tools", modelToolsPage: "studio" }));
  await page.locator("[data-workbench-model-studio]").waitFor();
}

async function inspect(page, target, field) {
  await page.locator(`[data-model-inspect="${target}"]`).click();
  await page.waitForFunction(field => document.activeElement?.getAttribute("data-model-field") === field, field,
    { timeout: 5000 });
}

test("Chinese six-bay tutorial opens support fields for the selected node without clipping", { timeout: 90_000 }, async () => {
  await usingWorkbench(async page => {
    await page.setViewportSize({ width: 1366, height: 820 });
    await openWorkbench(page);
    await page.evaluate(() => window.__kyuubikiPwdt.buildParametricTruss2d({
      bays: 6, span: 18, height: 3.5, loadY: -1500, modelName: "tutorial-truss-v1",
    }));
    await invoke(page, "settings/patch", { language: "zh" });
    await page.locator('[data-workbench-layout-menu][aria-label="布局"]').waitFor();
    await page.evaluate(() => window.__kyuubikiPwdt.openSidebar("model"));
    await page.locator('.panel-tab[data-workbench-model-tab="tree"]').click();
    await tree(page, "node", 0).click();
    await inspect(page, "support", "fix_x");
    assert.equal(await property(page, "fix_x").isChecked(), true);
    assert.equal(await property(page, "fix_y").isChecked(), true);
    const buttons = page.locator("[data-model-node-page]");
    assert.equal(await buttons.count(), 3);
    assert.ok(await buttons.evaluateAll(items => items.every(item => item.scrollWidth <= item.clientWidth + 1)));
    const list = tree(page, "node", 0).locator("xpath=ancestor::div[contains(@class,'virtual-list__viewport')]");
    assert.equal(await list.evaluate(view => {
      const rows = view.querySelectorAll(".virtual-list__row");
      return rows[5].offsetTop - rows[0].offsetTop;
    }), await list.evaluate(view => view.clientHeight));
    if (process.env.KYUUBIKI_NODE_SCREENSHOT) {
      await page.mouse.move(0, 0);
      await page.screenshot({ path: process.env.KYUUBIKI_NODE_SCREENSHOT, animations: "disabled" });
    }
  });
});

test("Hierarchy groups, search and range selection share the planar viewport and batch selection", { timeout: 90_000 }, async () => {
  await usingWorkbench(async page => {
    await openWorkbench(page);
    await page.evaluate(() => window.__kyuubikiPwdt.buildParametricTruss2d({ bays: 6, span: 18, height: 3.5, loadY: -1500 }));
    await page.evaluate(() => window.__kyuubikiPwdt.openSidebar("model"));
    await page.locator('.panel-tab[data-workbench-model-tab="tree"]').click();
    const search = page.locator("[data-hierarchy-search]");
    const header = page.locator('[data-hierarchy-group="node"] > button');
    await header.click();
    assert.equal(await tree(page, "node", 0).count(), 0);
    assert.equal(await tree(page, "member", 0).count(), 1);
    await search.fill("not-a-node");
    await page.locator('[data-model-hierarchy] [role="status"]').waitFor();
    await search.fill("T2");
    await search.press("Enter");
    const centered = () => page.waitForFunction(() => {
      const node = document.querySelector(".viewport-svg .node-base--active");
      return node && Math.abs(node.cx.baseVal.value - 490) < 0.01 && Math.abs(node.cy.baseVal.value - 230) < 0.01;
    }, null, { timeout: 5000 });
    await centered();
    assert.equal(await page.evaluate(() => window.__kyuubikiPwdt.state().selectedNode), 9);
    await search.press("Escape");
    assert.equal(await header.getAttribute("aria-expanded"), "false");
    await header.click();
    await inspect(page, "support", "fix_x");
    await page.locator("[data-hierarchy-fit]").click();
    await page.waitForFunction(() => document.querySelector(".node-base--active")?.cx.baseVal.value !== 490);
    await page.locator("[data-hierarchy-frame]").click();
    await centered();
    await page.locator("[data-hierarchy-fit]").click();
    await search.fill("#3");
    await search.press("Enter");
    assert.equal(await tree(page, "node", 3).getAttribute("aria-pressed"), "true");
    await search.press("Escape");
    await page.locator("[data-hierarchy-fit]").click();
    await tree(page, "node", 0).click({ modifiers: ["Shift"] });
    await page.locator('[data-model-multiple="4"]').waitFor({ timeout: 5000 });
    assert.equal(await page.locator(".viewport-svg .node-base--active").count(), 4);
    const selected = async () => (await invoke(page, "state/inspectModelBatch", { query: { kind: "current" } })).nodes;
    assert.equal(await selected(), 4);
    await tree(page, "node", 2).click({ modifiers: ["ControlOrMeta"] });
    assert.equal(await tree(page, "node", 2).getAttribute("aria-pressed"), "false");
    assert.equal(await page.locator(".viewport-svg .node-base--active").count(), 3);
    await page.locator('[data-model-multiple="3"]').waitFor({ timeout: 5000 });
    assert.equal(await selected(), 3);
    await tree(page, "member", 0).click();
    await tree(page, "member", 2).click({ modifiers: ["Shift"] });
    assert.equal(await page.locator(".viewport-svg .bar--selected").count(), 3);
    assert.equal(await page.locator(".viewport-svg .node-base--active").count(), 0);
    await page.locator("[data-hierarchy-clear]").click();
    assert.equal(await page.locator("[data-model-hierarchy] [aria-pressed=true]").count(), 0);
  });
});

test("Hierarchy uses the axial mesh before solving, not the previous truss or a fake displacement", { timeout: 90_000 }, async () => {
  await usingWorkbench(async page => {
    await openWorkbench(page);
    await invoke(page, "nav/setStudyKind", { studyKind: "axial_bar_1d" });
    await page.evaluate(() => window.__kyuubikiPwdt.openSidebar("model"));
    await page.locator('.panel-tab[data-workbench-model-tab="tree"]').click();
    const svg = page.getByLabel("Axial bar response", { exact: true });
    await svg.locator("polyline.bar--base").waitFor({ state: "attached", timeout: 5000 });
    assert.equal(await svg.locator("polyline.bar--deformed").count(), 0);
    assert.equal(await tree(page, "node", 0).getAttribute("title"), "N0");
    assert.equal(await tree(page, "member", 0).getAttribute("title"), "E0");
    const search = page.locator("[data-hierarchy-search]");
    await search.fill("E0");
    await search.press("Enter");
    await page.waitForFunction(() => {
      const line = document.querySelector("line.bar--selected");
      return line && Math.abs((line.x1.baseVal.value + line.x2.baseVal.value) / 2 - 490) < 0.01;
    }, null, { timeout: 5000 });
    await search.fill("N0");
    await search.press("Enter");
    await svg.locator('.node-base--active[cx="490"]').waitFor({ timeout: 5000 });
    await page.locator("[data-hierarchy-fit]").click();
    await svg.locator('.node-base--active[cx="80"]').waitFor({ timeout: 5000 });
  });
});

test("Hierarchy fits all four corners and keeps selection separate from the camera", { timeout: 90_000 }, async () => {
  await usingWorkbench(async page => {
    await openWorkbench(page);
    await invoke(page, "nav/setStudyKind", { studyKind: "plane_quad_2d" });
    await page.evaluate(() => window.__kyuubikiPwdt.openSidebar("model"));
    await page.locator('.panel-tab[data-workbench-model-tab="tree"]').click();
    await tree(page, "member", 0).click();
    await page.locator("[data-hierarchy-frame]").click();
    await page.waitForFunction(() => {
      const quad = document.querySelector(".plane-triangle--active");
      if (!quad || quad.points.length !== 4) return false;
      const box = quad.getBBox();
      return Math.abs(box.x + box.width / 2 - 490) < 0.01 && Math.abs(box.y + box.height / 2 - 230) < 0.01;
    }, null, { timeout: 5000 });
    await page.locator("[data-hierarchy-clear]").click();
    assert.equal(await page.locator(".plane-triangle--active").count(), 0);
    await page.locator("[data-hierarchy-fit]").click({ timeout: 5000 });
    await tree(page, "node", 0).click();
    await tree(page, "node", 2).click({ modifiers: ["Shift"] });
    assert.equal(await page.locator(".node-base--active").count(), 3);
  });
});

test("Hierarchy frames 3D selections and skips filtered nodes without running link gestures", { timeout: 90_000 }, async () => {
  await usingWorkbench(async page => {
    const model = materialModel();
    model.nodes[1].id = "other";
    model.nodes.push({ ...model.nodes[0], id: "node-2", x: 2, z: 1 });
    model.elements.push({ ...model.elements[0], id: "member-1", node_i: 1, node_j: 2 });
    await openWorkbench(page);
    await invoke(page, "state/replaceTruss3dModel", model);
    await page.evaluate(() => window.__kyuubikiPwdt.openSidebar("model"));
    await page.locator('.panel-tab[data-workbench-model-tab="tree"]').click();
    await invoke(page, "selection/set3d", { nodeIndices: [1], anchorNodeIndex: 1, memberDraftNodeIndices: [1], linkMode: true });
    const search = page.locator("[data-hierarchy-search]");
    await search.fill("node-");
    await search.press("Enter");
    // On a compact truss the camera fits the surrounding frame, not a fixed 8x zoom.
    await page.waitForFunction(() => {
      const viewport = document.querySelector(".viewport-3d-shell");
      const joint = viewport?.querySelector('[data-truss3d-node="0"].node-base--active');
      if (!joint || Math.abs(joint.cx.baseVal.value - 490) > 0.01 || Math.abs(joint.cy.baseVal.value - 256) > 0.01) return false;
      return [0, 1, 2].every(index => {
        const node = viewport.querySelector(`[data-truss3d-node="${index}"]`);
        return node && Math.abs(node.cx.baseVal.value - 490) < 370 && Math.abs(node.cy.baseVal.value - 256) < 140;
      });
    }, null, { timeout: 5000 });
    await tree(page, "node", 0).press("Shift+ArrowDown");
    assert.deepEqual(await page.evaluate(() => window.__kyuubikiPwdt.state().selectedTruss3dNodeIndices), [0, 2]);
    await search.press("Escape");
    await page.locator("[data-hierarchy-fit]").click();
    await page.locator('.viewport-3d-shell[data-camera-zoom="1"]').waitFor({ timeout: 5000 });
    assert.equal(await page.locator("[data-model-tree-member]").count(), 2);
    await tree(page, "member", 0).click();
    await inspect(page, "material", "material");
    await page.locator("[data-hierarchy-frame]").click();
    await page.waitForFunction(() => Number(document.querySelector(".viewport-3d-shell")?.dataset.cameraZoom) > 1,
      null, { timeout: 5000 });
    await tree(page, "member", 1).click({ modifiers: ["Shift"] });
    await page.locator("[data-hierarchy-frame]").click();
    await page.waitForFunction(() => document.querySelectorAll('[data-truss3d-element][data-selected="true"]').length === 2,
      null, { timeout: 5000 });
  });
});

test("frame results sorted by value retain the original member selection across sort changes", { timeout: 90_000 }, async () => {
  await usingWorkbench(async (page, library) => {
    await openWorkbench(page);
    const solver = await installProjectionSolver(page);
    solver.beforeJobResponse = () => {
      const result = solver.results[0];
      delete result.max_temperature_delta;
      Object.assign(result, { max_rotation: 0, max_moment: 10, max_stress: 10 });
      for (const node of result.nodes) node.rz = 0;
      for (const element of result.elements) {
        const value = element.index === 1 ? 10 : element.index === 2 ? 5 : 1;
        Object.assign(element, { max_combined_stress: value, max_bending_stress: value, axial_stress: value,
          axial_force_i: value, axial_force_j: -value, shear_force_i: value, shear_force_j: -value, moment_i: value, moment_j: -value });
      }
    };
    await invoke(page, "nav/setStudyKind", { studyKind: "frame_2d" });
    await invoke(page, "job/run");
    await page.evaluate(() => window.__kyuubikiPwdt.openSidebar("model"));
    await page.locator('.panel-tab[data-workbench-model-tab="tree"]').click();
    const list = page.locator(".table-like").filter({ has: tree(page, "member", 1) });
    await list.getByRole("button", { name: "Results", exact: true }).click();
    const sort = list.locator(".button-row button");
    await sort.last().click();
    const first = list.locator("[data-model-tree-member]").first();
    assert.equal(await first.getAttribute("title"), solver.results[0].elements[1].id);
    await first.click();
    assert.equal(await page.evaluate(() => window.__kyuubikiPwdt.state().selectedElement), 1);
    await sort.first().click();
    assert.match(await tree(page, "member", 1).getAttribute("class"), /row--active/);
    assert.equal(await first.getAttribute("title"), solver.results[0].elements[0].id);
    await sort.last().click();
    await tree(page, "member", 0).click({ modifiers: ["Shift"] });
    assert.equal(await tree(page, "member", 0).getAttribute("aria-pressed"), "true");
    assert.equal(await list.locator("[data-model-tree-member][aria-pressed=true]").count(), 3);
    await sort.first().click();
    assert.equal(await list.locator("[data-model-tree-member][aria-pressed=true]").count(), 3);
    await sort.last().click();
    await tree(page, "member", 1).click();
    await tree(page, "member", 2).click({ modifiers: ["Shift"] });
    await inspect(page, "material", "material");
    assert.match(await page.locator("[data-model-material-batch]").innerText(), /b0, c1/);
    await inspect(page, "geometry", "area");
    await property(page, "section_modulus").fill("0.00072");
    await page.locator("[data-model-apply-geometry]").click();
    await inspect(page, "material", "material");
    await property(page, "material").selectOption("mat-1");
    await page.locator("[data-model-open-materials]").click();
    await materialPage(page, "add").click({ timeout: 5000 });
    await materialControl(page, "add-custom").click();
    await page.locator('[data-workbench-material-editor="mat-2"]').waitFor({ timeout: 5000 });
    await materialControl(page, "modulus").fill("95");
    assert.equal(await property(page, "material").inputValue(), "", "editing the library discards the pending choice");
    assert.ok(await materialControl(page, "apply-selected").isEnabled());
    await materialControl(page, "apply-selected").click();
    const saved = await savePayload(page, library);
    assert.notEqual(saved.elements[0].section_modulus, 0.00072);
    assert.deepEqual(saved.elements.slice(1).map(e => e.section_modulus), [0.00072, 0.00072]);
    assert.deepEqual(saved.elements.map(e => e.youngs_modulus), [210e9, 95e9, 95e9]);
    assert.deepEqual(saved.elements.map(e => e.material_id), ["mat-1", "mat-2", "mat-2"]);
  });
});

test("filtered 3D members share a guarded material edit, one undo and a saved solver input", { timeout: 90_000 }, async () => {
  await usingWorkbench(async (page, library) => {
    const model = materialModel(2);
    model.elements[0].id = "outer-left";
    model.nodes.push({ ...model.nodes[0], id: "node-2", x: 1, z: 1 });
    model.elements.push({ ...model.elements[0], id: "inner", node_i: 1, node_j: 2 },
      { ...model.elements[0], id: "outer-right", node_i: 2, node_j: 0 });
    await openMaterials(page, 2, model);
    await page.locator('[data-workbench-material-id="sample-1"]').click();
    await materialControl(page, "modulus").fill("125");
    await page.locator('.panel-tab[data-workbench-model-tab="tree"]').click();
    const search = page.locator("[data-hierarchy-search]");
    const apply = page.locator("[data-model-apply-material]");
    await tree(page, "member", 0).click();
    await tree(page, "member", 1).click({ modifiers: ["Shift"] });
    await inspect(page, "material", "material");
    assert.ok(await apply.isDisabled());
    await property(page, "material").selectOption("sample-1");
    await search.fill("outer");
    await tree(page, "member", 2).click({ modifiers: ["Shift"] });
    assert.equal(await property(page, "material").inputValue(), "", "same count, different targets must discard preview");
    assert.ok(await apply.isDisabled());
    assert.match(await page.locator("[data-model-material-batch]").innerText(), /outer-left, outer-right/);
    await property(page, "material").selectOption("sample-1");
    await apply.click();
    await inspect(page, "geometry", "area");
    await property(page, "area").fill("0.012");
    await page.locator("[data-model-apply-geometry]").click();
    const areas = async () => (await savePayload(page, library)).elements.map(e => e.area);
    assert.deepEqual(await areas(), [0.012, 0.01, 0.012]);
    await invoke(page, "history/undo");
    assert.deepEqual(await areas(), [0.01, 0.01, 0.01]);
    const ids = async () => (await savePayload(page, library)).elements.map(e => e.material_id);
    assert.deepEqual(await ids(), ["sample-1", "sample-0", "sample-1"]);
    await invoke(page, "history/undo");
    assert.deepEqual(await ids(), ["sample-0", "sample-0", "sample-0"]);
    await invoke(page, "history/redo");
    assert.deepEqual(await ids(), ["sample-1", "sample-0", "sample-1"]);
    await invoke(page, "history/redo");
    assert.deepEqual(await areas(), [0.012, 0.01, 0.012]);
    await openWorkbench(page);
    await openSavedModels(page);
    await page.locator("button.history-item").filter({ hasText: "compact-panel-model" }).first().click();
    await page.waitForFunction(() => window.__kyuubikiPwdt.state().studyKind === "truss_3d", null, { timeout: 5000 });
    await page.route("**/api/v1/fem/truss-3d/jobs", route => route.fulfill({ status: 422, json: { error: "fixture_stop" } }));
    const request = page.waitForRequest("**/api/v1/fem/truss-3d/jobs", { timeout: 8000 });
    await page.evaluate(() => window.__kyuubikiPwdt.openSidebar("model"));
    await page.evaluate(() => window.__kyuubikiPwdt.openTabs({ modelTab: "tools", modelToolsPage: "study" }));
    await page.locator("[data-workbench-model-study-run]").click();
    const input = (await request).postDataJSON();
    assert.deepEqual(input.elements.map(e => e.youngs_modulus), [125e9, 70e9, 125e9]);
    assert.deepEqual(input.elements.map(e => e.area), [0.012, 0.01, 0.012]);
  });
});

async function prepareLoadedStrip(page, studyKind) {
  const nodes = [0, 1, 2, 3].flatMap(y => [0, 1].map(x => ({
    id: "p" + (2 * y + x), x, y, fix_x: x === 0, fix_y: x === 0, load_x: 0, load_y: 0,
  })));
  const elements = [0, 2, 4].flatMap(i => {
    const base = { id: "cell-" + i, node_i: i, node_j: i + 1, node_k: i + 3,
      thickness: 0.001, youngs_modulus: 70e9, poisson_ratio: 0.3 };
    return studyKind === "plane_quad_2d" ? [{ ...base, node_l: i + 2 }]
      : [base, { ...base, id: "cell-" + (i + 1), node_j: i + 3, node_k: i + 2 }];
  });
  await invoke(page, "state/replacePlaneModel", { study_kind: studyKind, nodes, elements });
  const { boundary } = await invoke(page, "model/inspectPanelEdge", { edge: "right" });
  const edit = { kind: "totalLoad", x: 0, y: -6 };
  await invoke(page, "model/applyPanelEdge", { edge: "right", edgeToken: boundary.edgeToken, edit });
}

for (const kind of ["truss_2d", "thermal_truss_2d", "thermal_truss_3d", "thermal_frame_2d",
  "plane_triangle_2d", "plane_quad_2d"]) {
  test(`Hierarchy batch changes only the two selected elements in ${kind}`, { timeout: 90_000 }, async () => {
    await usingWorkbench(async (page, library) => {
      await openWorkbench(page);
      const plane = kind.startsWith("plane_");
      if (plane) await prepareLoadedStrip(page, kind);
      else await invoke(page, "nav/setStudyKind", { studyKind: kind });
      const before = await savePayload(page, library);
      await page.evaluate(() => window.__kyuubikiPwdt.openSidebar("model"));
      await page.locator('.panel-tab[data-workbench-model-tab="tree"]').click();
      await tree(page, "member", 0).click({ timeout: 5000 });
      await tree(page, "member", 1).click({ modifiers: ["Shift"], timeout: 5000 });
      await inspect(page, "material", "material");
      await page.locator("[data-model-open-materials]").click({ timeout: 5000 });
      await materialPage(page, "add").click();
      const alloy = { id: "test-alloy", name: "Test alloy", youngs_modulus: 81e9, poisson_ratio: 0.27 };
      await materialControl(page, "import").setInputFiles({ name: "alloy.json", mimeType: "application/json",
        buffer: Buffer.from(JSON.stringify([alloy])) });
      await page.locator('select[data-model-field="material"]').selectOption(alloy.id, { timeout: 5000 });
      await page.locator("[data-model-apply-material]").click();
      const saved = await savePayload(page, library);
      assert.deepEqual(saved.elements, before.elements.map((element, i) => i > 1 ? element : {
        ...element, material_id: alloy.id, youngs_modulus: alloy.youngs_modulus,
        ...(plane ? { poisson_ratio: alloy.poisson_ratio } : {}),
      }));
      assert.deepEqual(saved.nodes, before.nodes);
      await page.locator('.panel-tab[data-workbench-model-tab="tree"]').click();
      await tree(page, "member", 0).click();
      await tree(page, "member", 1).click({ modifiers: ["Shift"] });
      const dimension = plane ? "thickness" : "area";
      await inspect(page, "geometry", dimension);
      const updated = plane ? 0.003 : 0.007;
      await property(page, dimension).fill(String(updated));
      await page.locator("[data-model-apply-geometry]").click();
      const edited = await savePayload(page, library);
      assert.deepEqual(edited.elements, saved.elements.map((e, i) => i > 1 ? e : { ...e, [dimension]: updated }));
      assert.deepEqual(edited.nodes, before.nodes);
      if (plane) {
        assert.deepEqual(edited.panel_edge_conditions, saved.panel_edge_conditions);
        assert.deepEqual(saved.panel_edge_conditions.rules, [{ edge: "right", edit: { kind: "totalLoad", x: 0, y: -6 } }]);
        assert.deepEqual(saved.nodes.filter(node => node.x === 1).map(node => node.load_y), [-1, -2, -2, -1]);
      }
    });
  });
}

test("tree shortcuts reopen properties only on request; node fields and material edits reach the right saved 3D object", { timeout: 90_000 }, async () => {
  await usingWorkbench(async (page, library) => {
    const model = materialModel(2);
    model.nodes.push({ ...model.nodes[0], id: "node-2", x: 1, z: 1 });
    model.elements.push({ ...model.elements[0], id: "member-1", node_i: 1, node_j: 2 });
    await openMaterials(page, 2, model);
    await page.locator('[data-workbench-model-tab="tree"]').click();
    await page.locator('[data-workbench-inspector-tab-target="result"]').click();
    await tree(page, "node", 1).click();
    assert.equal(await page.locator('[data-workbench-inspector-tab="result"]').count(), 1);
    const toggle = page.locator('[data-workbench-toggle-dock="inspector"]');
    await toggle.click();
    assert.equal(await toggle.getAttribute("aria-pressed"), "false");
    await inspect(page, "load", "load_x");
    assert.equal(await toggle.getAttribute("aria-pressed"), "true");
    assert.equal(await property(page, "load_x").inputValue(), "10");
    await property(page, "load_z").fill("-250");
    await inspect(page, "support", "fix_x");
    await property(page, "fix_z").uncheck();
    await inspect(page, "geometry", "x");
    assert.equal(await property(page, "x").inputValue(), "1");
    await tree(page, "node", 0).click();
    assert.equal(await property(page, "fix_z").isChecked(), true);
    await tree(page, "node", 1).click();
    assert.equal(await property(page, "load_z").inputValue(), "-250");
    if (process.env.KYUUBIKI_INSPECTION_SCREENSHOT) await page.screenshot({ path: process.env.KYUUBIKI_INSPECTION_SCREENSHOT });
    await tree(page, "member", 0).click();
    assert.equal(await page.locator("[data-model-node-page]").count(), 0);
    await inspect(page, "material", "material");
    await property(page, "material").selectOption("sample-1");
    assert.equal(await property(page, "youngs_modulus").isEditable(), false);
    await tree(page, "member", 1).click();
    assert.equal(await property(page, "material").inputValue(), "sample-0");
    await property(page, "material").selectOption("");
    await property(page, "youngs_modulus").fill("72.5");
    assert.equal(await property(page, "youngs_modulus").inputValue(), "72.5");
    const saved = await savePayload(page, library);
    assert.equal(saved.nodes[0].load_z, 0);
    assert.equal(saved.nodes[0].fix_z, true);
    assert.equal(saved.nodes[1].load_z, -250);
    assert.equal(saved.nodes[1].fix_z, false);
    assert.equal(saved.elements[0].material_id, "sample-1");
    assert.equal(saved.elements[1].material_id, undefined);
    assert.equal(saved.elements[1].youngs_modulus, 72.5e9);

    await openWorkbench(page);
    await openSavedModels(page);
    await page.locator("button.history-item").filter({ hasText: "compact-panel-model" }).first().click();
    await page.waitForFunction(() => window.__kyuubikiPwdt.state().studyKind === "truss_3d", null, { timeout: 5000 });
    // Inspect the actual request after resolving material IDs, not a synthetic solver result.
    await page.route("**/api/v1/fem/truss-3d/jobs", route => route.fulfill({ status: 422, json: { error: "fixture_stop" } }));
    const request = page.waitForRequest("**/api/v1/fem/truss-3d/jobs", { timeout: 8000 });
    await page.evaluate(() => window.__kyuubikiPwdt.openSidebar("model"));
    await page.evaluate(() => window.__kyuubikiPwdt.openTabs({ modelTab: "tools", modelToolsPage: "study" }));
    await page.locator("[data-workbench-model-study-run]").click();
    const input = (await request).postDataJSON();
    assert.equal(input.nodes[1].load_z, -250);
    assert.equal(input.nodes[1].fix_z, false);
    assert.deepEqual(input.elements.map(e => e.youngs_modulus), [70e9, 72.5e9]);
  });
});

test("spring nodes and thermal truss materials edit the active study, not the regular truss or plane", { timeout: 90_000 }, async () => {
  await usingWorkbench(async (page, library) => {
    await openWorkbench(page);
    await page.evaluate(() => window.__kyuubikiPwdt.openSidebar("model"));
    for (const studyKind of ["spring_3d", "thermal_truss_2d", "thermal_truss_3d"]) {
      await invoke(page, "nav/setStudyKind", { studyKind });
      await showStudio(page);
      assert.equal(await studioAction(page, "add-node").count(), 0);
      await page.locator('.panel-tab[data-workbench-model-tab="tree"]').click();
      if (studyKind === "spring_3d") {
        await tree(page, "node", 0).click();
        await inspect(page, "load", "load_x");
        await property(page, "load_z").fill("125");
        const saved = await savePayload(page, library);
        assert.equal(saved.nodes[0].load_z, 125);
        assert.equal(await tree(page, "member", 0).locator("span").last().innerText(), saved.elements[0].stiffness.toExponential(3));
        continue;
      }
      await tree(page, "member", 0).click();
      await page.evaluate(() => window.__kyuubikiPwdt.openTabs({ modelTab: "tools", modelToolsPage: "materials" }));
      await materialPage(page, "add").click();
      await materialControl(page, "add-custom").click();
      await materialControl(page, "modulus").fill("68.75");
      await materialControl(page, "apply-selected").click();
      const saved = await savePayload(page, library);
      assert.equal(saved.elements[0].youngs_modulus, 68.75e9);
      assert.ok(Number.isFinite(saved.elements[0].thermal_expansion));
      assert.ok(Number.isFinite(saved.nodes[0].temperature_delta));
      assert.equal(saved.materials.find(m => m.id === saved.elements[0].material_id).youngs_modulus, 68.75e9);
    }
  });
});

test("studio never treats a 3D group as its first node and closes stale menus on PWDT selection", { timeout: 90_000 }, async () => {
  await usingWorkbench(async page => {
    await openWorkbench(page);
    await invoke(page, "state/replaceTruss3dModel", materialModel());
    await page.evaluate(() => window.__kyuubikiPwdt.openSidebar("model"));
    await showStudio(page);
    const select = indices => invoke(page, "selection/query3d", { query: { kind: "indices", indices } });
    await select([]);
    assert.equal(await studioAction(page, "branch").count(), 0);
    await select([0]);
    await studioAction(page, "branch").focus();
    await page.keyboard.press("Shift+F10");
    await studioAction(page, "delete-node").waitFor({ state: "visible" });
    await select([0, 1]);
    await page.locator('[data-model-multiple="2"]').waitFor();
    assert.equal(await page.locator('[data-action-menu="model"][open]').count(), 0);
    assert.equal(await page.locator('[data-model-node], [data-model-inspect="load"], [data-model-inspect="support"]').count(), 0);
    await inspect(page, "geometry", "x");
    assert.equal(await page.locator('[data-model-multiple="2"] [data-model-geometry-batch="node"]').count(), 1);
    assert.ok(await page.locator("[data-model-apply-geometry]").isDisabled());
    for (const name of ["delete-node", "branch", "toggle-member"]) assert.equal(await studioAction(page, name).count(), 0);
    await page.locator('[data-workbench-model-tab="tree"]').click();
    await page.locator('[data-model-selection="multiple"] [data-model-open-studio]').click();
    await page.locator('[data-model-batch="toggle"]').waitFor();
    await select([1]);
    await inspect(page, "support", "fix_x");
    assert.equal(await property(page, "fix_x").isChecked(), false);
  });
});

test("2D studio distinguishes a draft pair from a single node or member and preserves undo", { timeout: 90_000 }, async () => {
  await usingWorkbench(async page => {
    await openWorkbench(page);
    await invoke(page, "nav/setStudyKind", { studyKind: "truss_2d" });
    await page.evaluate(() => window.__kyuubikiPwdt.openSidebar("model"));
    await showStudio(page);
    await page.locator('[data-workbench-model-tab="tree"]').click();
    await tree(page, "node", 0).click();
    await inspect(page, "load", "load_x");
    assert.equal(await property(page, "load_z").count(), 0);
    await tree(page, "node", 1).click();
    await page.locator('[data-workbench-model-tab="tools"]').click();
    await studioAction(page, "toggle-member").waitFor();
    await page.locator('[data-workbench-model-tab="tree"]').click();
    await tree(page, "member", 0).click();
    await page.locator('[data-workbench-model-tab="tools"]').click();
    for (const name of ["toggle-member", "branch", "delete-node"]) assert.equal(await studioAction(page, name).count(), 0);
    const count = async () => page.evaluate(() => window.__kyuubikiPwdt.state().selectedElement);
    assert.equal(await count(), 0);
    await page.locator('[data-action-menu="model"] > summary').click();
    await studioAction(page, "delete-member").click();
    assert.equal(await count(), null);
    await studioAction(page, "undo").click();
    await studioAction(page, "redo").waitFor();
    assert.equal(await studioAction(page, "redo").isEnabled(), true);
  });
});

async function mockAudit(page) {
  const events = Array.from({ length: 23 }, (_, i) => ({
    event_id: `event-${i}`, event_type: "automation", source: i % 2 ? "assistant" : "script",
    action: `research/step-${i}`, risk: "low", status: "completed", note: `Research event ${i}`,
    context: { study_kind: "truss_3d", project_id: "qualification-project", model_version_id: "audit-model" },
    occurred_at: new Date(Date.now() - i * 1000).toISOString(),
  }));
  const requests = [];
  await page.route("**/api/v1/**security-events*", async (route) => {
    const url = new URL(route.request().url());
    if (route.request().method() !== "GET") return route.fallback();
    requests.push(url);
    const matched = events.filter((entry) => ["source", "risk", "status", "action"].every((key) =>
      !url.searchParams.has(key) || entry[key].includes(url.searchParams.get(key))));
    if (url.pathname.endsWith(".csv")) return route.fulfill({ contentType: "text/csv", body: `event_id\n${matched.map((entry) => entry.event_id).join("\n")}\n` });
    if (url.pathname.includes("/export/")) return route.fulfill({ json: { exported_at: new Date().toISOString(), events: matched,
      filters: Object.fromEntries(url.searchParams), summary: { total: matched.length } } });
    return route.fulfill({ json: { events: matched } });
  });
  return { events, requests };
}

async function openRuntime(page, tab) {
  await page.evaluate(() => window.__kyuubikiPwdt.openSidebar("system"));
  await page.locator('[data-workbench-system-surface-tab="runtime"]').click();
  await page.locator(`[data-workbench-runtime-tab="${tab}"]`).click();
}

test("material library bounds 1000 entries and edits only the explicitly selected material", { timeout: 90_000 }, async () => {
  await usingWorkbench(async (page, library) => {
    await openMaterials(page, 1000);
    assert.equal(await page.locator("[data-workbench-material-id]").count(), 8);
    assert.equal(await page.locator("[data-workbench-material-editor]").count(), 0);
    await materialControl(page, "search").fill("sample-701");
    assert.equal(await page.locator("[data-workbench-material-id]").count(), 1);
    await page.locator('[data-workbench-material-id="sample-701"]').click();
    assert.equal(await page.locator("[data-workbench-material-editor]").count(), 1);
    await page.waitForFunction(() => document.activeElement?.getAttribute("data-workbench-material-control") === "name");
    await materialControl(page, "name").fill("Revised material");
    await materialControl(page, "modulus").fill("125");
    assert.equal(await materialControl(page, "apply-selected").isDisabled(), true);
    await materialPage(page, "browse").click();
    assert.equal(await materialControl(page, "search").inputValue(), "sample-701");
    await materialControl(page, "search").fill("revised material");
    await page.locator('[data-workbench-material-id="sample-701"]').click();
    assert.equal(await materialControl(page, "modulus").inputValue(), "125");
    const saved = await savePayload(page, library);
    assert.equal(saved.materials.length, 1000);
    assert.equal(saved.materials[701].name, "Revised material");
    assert.equal(saved.materials[701].youngs_modulus, 125e9);
    assert.equal(saved.materials[700].youngs_modulus, 70e9);
    assert.equal(saved.elements[0].material_id, "sample-0", "browsing or editing cannot assign another material");
    await materialPage(page, "browse").click();
    await materialControl(page, "search").fill("no such material");
    assert.equal(await page.locator("[data-workbench-material-id]").count(), 0);
    await materialControl(page, "search").fill("");
    await page.locator('[data-workbench-list-page="next"]').click();
    assert.equal(await page.locator("[data-workbench-material-id]").first().getAttribute("data-workbench-material-id"), "sample-8");
  });
});

test("material add, assign, visibility and delete keep the original model and undo chain", { timeout: 90_000 }, async () => {
  await usingWorkbench(async (page, library) => {
    await openMaterials(page);
    await materialPage(page, "add").click();
    await materialControl(page, "add-preset").click();
    await page.locator('[data-workbench-material-editor="mat-1"]').waitFor();
    await materialPage(page, "add").click();
    await materialControl(page, "add-custom").click();
    await page.locator('[data-workbench-material-editor="mat-2"]').waitFor();
    await materialControl(page, "name").fill("Custom research material");
    await materialControl(page, "modulus").fill("90");
    await materialControl(page, "visibility").click();
    await materialPage(page, "browse").click();
    assert.match(await page.locator('[data-workbench-material-id="mat-2"]').innerText(), /Hide/);
    await page.locator('[data-workbench-material-id="mat-2"]').click();
    await materialControl(page, "visibility").click();
    await materialMenu(page).click();
    await materialControl(page, "apply-all").click();
    assert.equal((await savePayload(page, library)).elements[0].material_id, "mat-2");
    await invoke(page, "history/undo");
    assert.equal((await savePayload(page, library)).elements[0].material_id, "sample-0");
    await materialMenu(page).click();
    await materialControl(page, "delete").click();
    assert.equal(await page.locator('[data-workbench-material-id="mat-2"]').count(), 0);
    await invoke(page, "history/undo");
    await page.locator('[data-workbench-material-id="mat-2"]').waitFor();
    await page.locator('[data-workbench-material-id="mat-2"]').click();
    assert.equal(await materialControl(page, "name").inputValue(), "Custom research material");
  });
});

test("material import can reuse the same filename without overwriting existing materials", { timeout: 90_000 }, async () => {
  await usingWorkbench(async (page, library) => {
    await openMaterials(page);
    for (const [id, name] of [["imported", "Imported first"], ["imported-2", "Imported revised"]]) {
      await materialPage(page, "add").click();
      await materialControl(page, "import").setInputFiles({ name: "research-materials.json", mimeType: "application/json",
        buffer: Buffer.from(JSON.stringify([{ id: "imported", name, youngs_modulus: 110e9 }])) });
      await page.locator(`[data-workbench-material-id="${id}"]`).waitFor();
      assert.match(await page.locator(`[data-workbench-material-id="${id}"]`).innerText(), new RegExp(name));
      assert.equal(await page.locator("[data-workbench-material-editor]").count(), 0);
    }
    const saved = await savePayload(page, library);
    assert.equal(saved.materials.filter((entry) => entry.id === "imported").length, 1);
    assert.equal(saved.materials.find((entry) => entry.id === "imported").name, "Imported first");
    assert.equal(saved.materials.find((entry) => entry.id === "imported-2").name, "Imported revised");
  });
});

test("audit subpages retain filters and export all matching events rather than the visible page", { timeout: 90_000 }, async () => {
  await usingWorkbench(async (page) => {
    const mock = await mockAudit(page);
    await openWorkbench(page);
    await openRuntime(page, "audit");
    assert.equal(await page.locator("[data-workbench-audit-event]").count(), 10);
    assert.equal(await page.locator("[data-workbench-audit-filter]").count(), 0);
    await page.locator('[data-workbench-list-page="next"]').click();
    await page.locator('[data-workbench-list-page="next"]').click();
    assert.equal(await page.locator("[data-workbench-audit-event]").count(), 3);
    for (const name of ["summary", "facets"]) {
      await auditPage(page, name).click();
      assert.equal(await page.locator("[data-workbench-audit-content]").count(), 1);
      assert.equal(await page.locator("[data-workbench-audit-event]").count(), 0);
    }
    await auditPage(page, "events").click();
    assert.equal(await page.locator("[data-workbench-audit-event]").count(), 3);
    const event = page.locator("[data-workbench-audit-event]").first();
    assert.equal(await event.locator("p").isVisible(), false);
    await event.locator("summary").click();
    assert.match(await event.locator("p").innerText(), /Research event/);
    await auditPage(page, "filters").click();
    const filtered = page.waitForResponse((response) => response.url().includes("security-events?") && response.url().includes("source=script"));
    await auditFilter(page, "source").selectOption("script");
    await filtered;
    await auditPage(page, "events").click();
    assert.equal(await page.locator("[data-workbench-audit-event]").count(), 10);
    assert.match(await page.locator('[data-workbench-audit="active-filters"]').innerText(), /Script/);
    await page.locator('[data-workbench-list-page="next"]').click();
    assert.equal(await page.locator("[data-workbench-audit-event]").count(), 2);
    await auditAction(page, "exports-toggle").click();
    for (const format of ["json", "csv"]) {
      const downloadPromise = page.waitForEvent("download");
      await auditAction(page, `export-${format}`).click();
      const content = await readFile(await (await downloadPromise).path(), "utf8");
      if (format === "json") assert.equal(JSON.parse(content).events.length, 12);
      else assert.equal(content.trim().split("\n").length, 13);
    }
    await auditPage(page, "filters").click();
    assert.equal(await auditFilter(page, "source").inputValue(), "script");
    await auditAction(page, "clear-filters").click();
    await auditPage(page, "events").click();
    await auditAction(page, "refresh").click();
    await page.waitForFunction(() => document.querySelector('[data-workbench-audit="panel"] .card-head > span')?.textContent === "23");
    assert.equal(await page.locator("[data-workbench-audit-event]").count(), 10);
    assert.equal(mock.requests.at(-1).searchParams.has("source"), false);
  });
});

test("runtime stack separates backend, protocol and storage panels without losing navigation", { timeout: 75_000 }, async () => {
  await usingWorkbench(async (page) => {
    await openWorkbench(page);
    await openRuntime(page, "stack");
    const stack = page.locator('[data-workbench-runtime-stack="panel"]');
    assert.equal(await stack.locator("section").count(), 1);
    await stack.locator('[data-workbench-runtime-stack-page="protocols"]').click();
    assert.equal(await stack.locator("section").count(), 1);
    await stack.locator('[data-workbench-runtime-stack-page="storage"]').click();
    await stack.locator(".runtime-overview-card").waitFor();
    await page.locator('[data-workbench-runtime-menu="toggle"]').click();
    await page.locator('[data-workbench-runtime-tab="security"]').click();
    assert.equal(await page.locator(".runtime-page-menu").getAttribute("open"), null);
    await page.locator('[data-workbench-runtime-menu="toggle"]').click();
    await page.locator('[data-workbench-runtime-tab="stack"]').click();
    assert.equal(await stack.locator('[data-workbench-runtime-stack-page="storage"]').getAttribute("aria-pressed"), "true");
    await stack.locator('[data-workbench-runtime-stack-page="storage"]').press("Home");
    assert.equal(await stack.locator('[data-workbench-runtime-stack-page="backend"]').getAttribute("aria-pressed"), "true");
  });
});

for (const viewport of [{ width: 1440, height: 1000 }, { width: 1024, height: 700 }, { width: 390, height: 844 }]) {
  test(`compact material and audit panels fit at ${viewport.width}px`, { timeout: 90_000 }, async () => {
    await usingWorkbench(async (page) => {
      await page.setViewportSize(viewport);
      await mockAudit(page);
      await openMaterials(page, 25);
      for (const target of ["materials", "material-edit", "material-add", "audit"]) {
        if (target === "material-edit") await page.locator('[data-workbench-material-id="sample-0"]').click();
        if (target === "material-add") await materialPage(page, "add").click();
        if (target === "audit") { await openRuntime(page, "audit"); await auditPage(page, "filters").click(); }
        const root = page.locator(target === "audit" ? '[data-workbench-audit="panel"]' : '[data-workbench-materials="panel"]');
        const bounds = await root.evaluate((element) => {
          const rect = element.getBoundingClientRect();
          return { width: rect.width, right: rect.right, client: element.clientWidth, scroll: element.scrollWidth };
        });
        assert.ok(bounds.width > 100 && bounds.right <= viewport.width + 2, JSON.stringify(bounds));
        assert.ok(bounds.scroll <= bounds.client + 2, JSON.stringify(bounds));
        const overflowing = await root.locator("input, select, button").evaluateAll((elements) => elements.filter((element) => {
          const parent = element.closest("section").getBoundingClientRect();
          const rect = element.getBoundingClientRect();
          return rect.width > 0 && (rect.left < parent.left - 2 || rect.right > parent.right + 2);
        }).map((element) => element.outerHTML));
        assert.deepEqual(overflowing, [], `${target} controls stay inside their panel`);
        await page.screenshot({ path: `${ROOT}/tmp/compact-panels-${target}-${viewport.width}.png` });
      }
    });
  });
}
