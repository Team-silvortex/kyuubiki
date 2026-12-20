import assert from "node:assert/strict";
import test from "node:test";
import { normalizeHubWorkloadEntry, normalizeRemoteWorkloadCatalogPayload, projectSummaryFromInspectPayload,
  workloadIdentity } from "../ui/hub-workload-library.js";
import { attachCurrentBundleToWorkload, openWorkloadInWorkbench } from "../ui/hub-workload-runtime.js";
import { createWorkloadRecovery } from "../ui/hub-workload-recovery.js";
import { hubMessage } from "../ui/hub-message.js";

test("handoff formats each token once and preserves literal project identifiers", () => {
  const values = { expected: "Beam $& {actual}", actual: "B $1 $' {expected}" };
  assert.equal(hubMessage("{expected}/{actual}/{expected}/{unknown}/{toString}", values),
    "Beam $& {actual}/B $1 $' {expected}/Beam $& {actual}/{unknown}/{toString}");
});

const current = () => true;

function fixture() {
  const entry = normalizeHubWorkloadEntry({ projectId: "pilot", label: "Cantilever", bundlePath: "export.kyuubiki" });
  const calls = [];
  const c = { elements: { projectBundlePath: { value: "selected.kyuubiki" } },
    state: { activeSection: "projects", projectsPage: "library", projectRouteRevision: 0 },
    workloadIdentity, normalizeHubWorkloadEntry, projectSummaryFromInspectPayload, loadHubWorkloadLibrary: () => [entry],
    saveHubWorkloadLibrary: rows => calls.push(rows), setWorkloadLibraryOutput: msg => calls.push(msg),
    handoffMessage: (key, values) => [key, ...Object.values(values ?? {})].join(" "),
    invokeTauri: async () => JSON.stringify({ project_id: "pilot" }),
    runAction: async action => { calls.push(action); return { action, status: "completed" }; } };
  return { entry, calls, c };
}

test("wrong, missing, non-string or unreadable identity cannot replace an attachment or launch Workbench", async () => {
  for (const inspect of [() => '{"project_id":"other"}', () => '{}', () => '{"project_id":123}', () => { throw Error("missing file"); }]) {
    for (const action of [attachCurrentBundleToWorkload, openWorkloadInWorkbench]) {
      const { c, entry, calls } = fixture();
      c.invokeTauri = inspect;
      await assert.rejects(action(c, entry, current), /handoffWrongId|missing file/);
      assert.deepEqual(calls, []);
      assert.equal(c.elements.projectBundlePath.value, "selected.kyuubiki");
    }
  }
});

test("a changed selection, removed row or departed Library cannot complete pending inspection", async () => {
  for (const change of [c => { c.elements.projectBundlePath.value = "another"; },
    c => { c.loadHubWorkloadLibrary = () => []; }, c => { c.state.projectsPage = "start"; },
    c => { c.state.projectRouteRevision += 2; }]) {
    for (const action of [attachCurrentBundleToWorkload, openWorkloadInWorkbench]) {
      const { c, entry, calls } = fixture();
      c.invokeTauri = async () => { change(c); return '{"project_id":"pilot"}'; };
      await assert.rejects(action(c, entry, current), /handoffChanged/);
      assert.deepEqual(calls, []);
    }
  }
});

test("superseding the row intent during inspection prevents both attachment and launch", async () => {
  for (const action of [attachCurrentBundleToWorkload, openWorkloadInWorkbench]) {
    const { c, entry, calls } = fixture();
    let revision = 1;
    c.invokeTauri = async () => { revision++; return '{"project_id":"pilot"}'; };
    c.openEditableProject = async id => { calls.push(id); };
    await assert.rejects(action(c, entry, () => revision === 1), /handoffChanged/);
    assert.deepEqual(calls, []);
  }
});

test("only the exact editable-project readback counts, never just a launcher receipt", async () => {
  for (const receipt of ["launched Workbench", "other", undefined, { status: "completed" }, "pilot"]) {
    const { c, entry, calls } = fixture();
    c.openEditableProject = async id => {
      assert.equal(id, "pilot");
      return { action: "open-workbench", status: "completed", selectedProjectId: receipt };
    };
    if (receipt === "pilot") assert.equal(await openWorkloadInWorkbench(c, entry, current), "handoffSelected pilot");
    else {
      await assert.rejects(openWorkloadInWorkbench(c, entry, current), /handoffUnconfirmed/);
      assert.deepEqual(calls, []);
    }
  }
});

test("only a confirmed lookup miss suggests the read-only archive; a read failure suggests refreshing", async () => {
  for (const [reason, key] of [["project_not_found", "handoffNotFound"], ["catalog_unavailable", "handoffLibraryUnavailable"],
    ["unconfirmed", "handoffUnconfirmed"]]) {
    const { c, entry, calls } = fixture();
    c.openEditableProject = async () => ({ action: "open-workbench", status: "failed", reason: "handoff:" + reason });
    await assert.rejects(openWorkloadInWorkbench(c, entry, current), new RegExp(key));
    assert.deepEqual(calls, []);
  }
});

test("a catalog URL is not a downloadable project package", () => {
  const [entry] = normalizeRemoteWorkloadCatalogPayload({ workloads: [{ label: "pilot", project_id: "p" }] }, "https://example.invalid/catalog");
  assert.equal(entry.downloadUrl, "");
});

function recoveryFixture(initial = null) {
  let raw = initial;
  const storage = { getItem: () => raw, setItem: (_, value) => { raw = value; }, removeItem: () => { raw = null; } };
  return { read: () => raw, reopen(entries) {
    const recovery = createWorkloadRecovery(() => storage);
    recovery.reconcile(entries);
    return recovery;
  } };
}

test("recovery bookmarks follow the attachment, not the display name, list order, or another bundle", () => {
  const { entry } = fixture();
  const other = { ...entry, projectId: "other" };
  const renamed = { ...entry, label: "Renamed" };
  const moved = { ...entry, bundlePath: "replacement.kyuubiki" };
  const disk = recoveryFixture();
  let marks = disk.reopen([other, entry]);
  marks.set(entry, "needed");
  marks = disk.reopen([renamed, other]);
  assert.equal(marks.get(other), undefined);
  assert.equal(marks.get(renamed), "needed");
  marks.set(renamed, "visited");
  marks = disk.reopen([moved, other]);
  assert.equal(marks.get(moved), undefined);
  assert.equal(disk.read(), null);
  marks.set(other, "visited");
  marks = disk.reopen([]);
  assert.equal(disk.read(), null);
  assert.equal(marks.get(other), undefined);
});

test("ambiguous local bindings are window-only and private catalog locators never enter bookmarks", () => {
  const a = { ...fixture().entry, sourceKind: "remote-catalog", downloadUrl: "https://example.invalid/one?signature=private" };
  const b = { ...a, downloadUrl: "https://example.invalid/two" };
  const disk = recoveryFixture();
  const marks = disk.reopen([a]);
  marks.set(a, "visited");
  assert.doesNotMatch(disk.read(), /https|signature|private/);
  marks.reconcile([a, b]);
  assert.equal(marks.get(a), undefined);
  marks.set(b, "needed");
  assert.equal(marks.get(a), undefined);
  assert.equal(marks.get(b), "needed");
  assert.equal(disk.read(), null);
  assert.equal(disk.reopen([a, b]).get(b), undefined);
});

test("invalid bookmarks never become actions; unavailable preferences keep recovery usable in-window", () => {
  const { entry } = fixture();
  for (const raw of ["{", "{}", JSON.stringify([[entry.projectId, entry.bundlePath, entry.sourceKind, "open"]])]) {
    assert.equal(recoveryFixture(raw).reopen([entry]).get(entry), undefined);
  }
  const marks = createWorkloadRecovery(() => { throw Error("storage denied"); });
  marks.reconcile([entry]);
  marks.set(entry, "needed");
  assert.equal(marks.get(entry), "needed");
  marks.delete(entry);
  assert.equal(marks.get(entry), undefined);
});
