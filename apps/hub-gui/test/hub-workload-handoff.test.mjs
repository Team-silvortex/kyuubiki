import assert from "node:assert/strict";
import test from "node:test";
import { normalizeHubWorkloadEntry, normalizeRemoteWorkloadCatalogPayload, projectSummaryFromInspectPayload,
  workloadIdentity } from "../ui/hub-workload-library.js";
import { attachCurrentBundleToWorkload, openWorkloadInWorkbench } from "../ui/hub-workload-runtime.js";

function fixture() {
  const entry = normalizeHubWorkloadEntry({ projectId: "pilot", label: "Cantilever", bundlePath: "export.kyuubiki" });
  const calls = [];
  const c = { elements: { projectBundlePath: { value: "selected.kyuubiki" } }, state: { activeSection: "projects", projectsPage: "library" },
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
      await assert.rejects(action(c, entry), /handoffWrongId|missing file/);
      assert.deepEqual(calls, []);
      assert.equal(c.elements.projectBundlePath.value, "selected.kyuubiki");
    }
  }
});

test("a changed selection, removed row or departed Library cannot complete pending inspection", async () => {
  for (const change of [c => { c.elements.projectBundlePath.value = "another"; },
    c => { c.loadHubWorkloadLibrary = () => []; }, c => { c.state.projectsPage = "start"; }]) {
    for (const action of [attachCurrentBundleToWorkload, openWorkloadInWorkbench]) {
      const { c, entry, calls } = fixture();
      c.invokeTauri = async () => { change(c); return '{"project_id":"pilot"}'; };
      await assert.rejects(action(c, entry), /handoffChanged/);
      assert.deepEqual(calls, []);
    }
  }
});

test("a rejected or missing launcher receipt is never reported as a successful handoff", async () => {
  for (const status of ["blocked", "cancelled", "failed", "missing", undefined]) {
    const { c, entry, calls } = fixture();
    c.runAction = async action => status ? { status, action } : null;
    await assert.rejects(openWorkloadInWorkbench(c, entry), /handoffNotLaunched/);
    assert.deepEqual(calls, []);
  }
});

test("a catalog URL is not a downloadable project package", () => {
  const [entry] = normalizeRemoteWorkloadCatalogPayload({ workloads: [{ label: "pilot", project_id: "p" }] }, "https://example.invalid/catalog");
  assert.equal(entry.downloadUrl, "");
});
