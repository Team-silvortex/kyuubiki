// Real option rows, using only synthetic categories and local UI callbacks.
// Unrelated cards, model data and the connection overlay are not mounted.
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadPanel, offlineDocumentPage } from "./workbench-checkpoint-documents.shared.mjs";

async function fields(t, target) {
  const { page, unexpected } = await offlineDocumentPage(t);
  t.after(() => assert.deepEqual(unexpected, []));
  await page.evaluate(() => {
    const hidden = () => null;
    const unused = new Proxy({}, { get: () => hidden });
    window.groupFixtures = {
      dynamic: { __esModule: true, default: () => hidden },
      "view-models": { classifyStudyKindDomain: value => value.split(":")[0] },
      materials: {}, helpers: {},
    };
    for (const name of ["object-tree", "result-helpers", "material-library-card", "model-tools-card", "parametric-card",
      "panel-convergence", "panel-edge", "hierarchy", "truss3d-tree-card", "workflow-control-flow-hint",
      "workflow-control-flow-quick-add-card", "workflow-control-flow-readiness-card", "workflow-control-flow-snapshot-card",
      "workflow-control-flow-template-swap-card", "workflow-control-flow-wire-overlay"]) {
      window.groupFixtures["workbench-" + name] = unused;
    }
  });
  await loadPanel(page, { panel: "groups" });
  assert.deepEqual(unexpected, []);
  await page.evaluate(target => {
    window.changes = [];
    const root = ReactDOM.createRoot(document.querySelector("main"));
    const select = name => window.changes.push(name);
    const options = [{ key: "one", label: "Group A" }, { key: "two", label: "Group B" }, { key: "none", label: "Empty" }];
    const studyKindOptionGroups = [
      { domainKey: "one", label: "Group A", options: [{ value: "one:first", label: "First" }] },
      { domainKey: "two", label: "Group B", options: [{ value: "two:other", label: "Other" }] },
    ];
    if (target === "catalog") {
      const { WorkbenchLibrarySamplesPanel } = parts["workbench-library-samples-panel"];
      root.render(React.createElement(WorkbenchLibrarySamplesPanel, {
        labels: { sampleLibrary: "Notes", studyDomain: "Category" }, samplePage: "catalog",
        sampleRows: [], workflowCatalogEntries: [], selectedSampleDomain: "thermal", setSelectedSampleDomain: select,
      }));
    } else if (target === "sidebar") {
      const { WorkbenchStudySidebar } = parts["workbench-study-sidebar"];
      window.showStudy = (studyKind = "one:first") => root.render(React.createElement(WorkbenchStudySidebar, {
        studyTab: "summary", studyDomainLabel: "Category", studyTypeLabel: "Document type",
        noDomainStudiesLabel: "No entries", studyDomainOptions: options, studyKind, onStudyKindChange: select,
        studyKindOptionGroups: structuredClone(studyKindOptionGroups), summaryRows: [], controlsRows: [],
      }));
      window.showStudy();
    } else if (target === "model") {
      const { buildWorkbenchModelContent } = parts["workbench-model-content"];
      studyKindOptionGroups[1].options.unshift({ value: "two:first", label: "First in B" });
      root.render(buildWorkbenchModelContent({
        t: { sections: {}, studyDomain: "Category", studyTypeLabel: "Document type" },
        studyKind: "two:other", studyDomainOptions: options, studyKindOptionGroups, selectStudyKind: select,
        undoStack: [], redoStack: [], studyControlsRows: [], trussModel: { nodes: [] }, displayTrussElements: [],
      }).modelStudyContent);
    } else {
      const { WorkbenchWorkflowControlFlowPlaneCard } = parts["workbench-workflow-control-flow-plane-card"];
      root.render(React.createElement(WorkbenchWorkflowControlFlowPlaneCard, {
        labels: { addEdgeLabel: "Connect" }, operatorDescriptors: [], validationIssues: [], invalidInputCount: 0,
        selectedNodes: [{ id: "choice", kind: "condition" }, { id: "note", inputs: [{ id: "text" }] }],
        selectedEdges: [], onSetControlFlowEdge: (...args) => window.changes.push(args),
      }));
    }
  }, target);
  return page;
}

async function settle(page, studyKind) {
  await page.evaluate(async kind => {
    if (kind) window.showStudy(kind);
    await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
  }, studyKind);
}

for (const surface of ["catalog", "model"]) {
  test(surface + " field: a title is not the first choice", async t => {
    const page = await fields(t, surface);
    await page.getByText("Category", { exact: true }).click();
    assert.deepEqual(await page.evaluate(() => window.changes), []);
    const group = page.getByRole("group", { name: "Category" });
    const buttons = group.getByRole("button");
    assert.equal(await buttons.nth(1).getAttribute("aria-pressed"), "true");
    await buttons.first().focus();
    await page.keyboard.press("Enter");
    assert.deepEqual(await page.evaluate(() => window.changes), [surface === "catalog" ? "mechanical" : "one:first"]);
  });
}

test("model field: the already active group must not reset the type to its first entry", async t => {
  const page = await fields(t, "model");
  assert.equal(await page.locator("[data-workbench-model-study-kind]").inputValue(), "two:other");
  await page.locator('[data-workbench-model-study-domain="two"]').click();
  assert.deepEqual(await page.evaluate(() => window.changes), []);
});

test("sidebar: browse a different group without committing its only entry or snapping back", async t => {
  const page = await fields(t, "sidebar");
  const select = page.getByRole("combobox");
  await page.getByText("Group B", { exact: true }).first().click();
  await settle(page, "one:first");
  assert.deepEqual(await select.locator("optgroup option").allTextContents(), ["Other"]);
  assert.equal(await select.inputValue(), "");
  await page.getByText("Category", { exact: true }).click();
  assert.equal(await page.getByRole("button", { name: "Group B" }).getAttribute("aria-pressed"), "true");
  assert.deepEqual(await page.evaluate(() => window.changes), []);
  await select.selectOption("two:other");
  assert.deepEqual(await page.evaluate(() => window.changes), ["two:other"]);
  await settle(page, "two:other");
  assert.equal(await select.inputValue(), "two:other");
  await page.getByRole("button", { name: "Empty" }).click();
  await settle(page);
  assert.equal(await select.isDisabled(), true);
  assert.equal(await page.getByText("No entries").count(), 1);
  await settle(page, "one:first");
  assert.equal(await select.inputValue(), "one:first");
  assert.equal(await select.isEnabled(), true);
  assert.deepEqual(await page.evaluate(() => window.changes), ["two:other"]);
});

test("connection row: whitespace cannot arm a port, but the button and select both work", async t => {
  const page = await fields(t, "flow");
  const row = page.locator(".workflow-control-flow-connection-row").first();
  const gap = await row.evaluate(el => {
    const button = el.querySelector("button").getBoundingClientRect();
    const select = el.querySelector("select").getBoundingClientRect();
    const x = (button.right + select.left) / 2, y = button.top + button.height / 2;
    if (document.elementFromPoint(x, y) !== el) throw Error("Expected a gap between the controls");
    return { x, y };
  });
  await page.mouse.click(gap.x, gap.y);
  const armed = page.locator(".workflow-control-flow-connection-row--armed");
  assert.equal(await armed.count(), 0);
  const button = row.getByRole("button");
  await button.focus();
  await page.keyboard.press("Enter");
  assert.equal(await armed.count(), 1);
  await page.keyboard.press("Escape");
  assert.equal(await armed.count(), 0);
  await row.getByRole("combobox", { name: /Connect.*choice\.if_true/ }).selectOption("note.text");
  assert.deepEqual(await page.evaluate(() => window.changes), [["outgoing", "choice", "if_true", "note.text"]]);
});
