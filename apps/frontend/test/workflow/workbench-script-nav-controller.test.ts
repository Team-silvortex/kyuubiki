import assert from "node:assert/strict";
import test from "node:test";

import { handleWorkbenchScriptNavAction } from "../../src/components/workbench/workbench-script-nav-controller.ts";

function createNavigationHarness(directRuntimeConflict: "multi-cluster exposure" | "mixed runtime modes" | null = null) {
  const writes: string[] = [];
  const state = {
    sidebarSection: "model",
    workflowPanelTab: "overview",
  };

  const invoke = (action: string, payload: Record<string, unknown>) =>
    handleWorkbenchScriptNavAction({
      action,
      payload,
      studyKind: "truss_2d",
      studyKindResetHandlers: {},
      resetActiveResult: () => {},
      setStudyKind: () => undefined,
      handleSidebarSectionChange: (section) => {
        state.sidebarSection = section;
      },
      recordHistory: () => undefined,
      changeStudyTypeLabel: "Change study type",
      setStudyTab: () => undefined,
      setModelTab: () => undefined,
      setModelToolsPage: () => undefined,
      setLibraryTab: () => undefined,
      setWorkflowPanelTab: (tab) => {
        state.workflowPanelTab = tab;
      },
      setSystemPanelTab: () => undefined,
      setAssistantWindowOpen: () => undefined,
      setSystemDataTab: () => undefined,
      handleLanguageChange: (value) => writes.push(value),
      setTheme: (value) => writes.push(value),
      getDirectRuntimeConflict: () => directRuntimeConflict,
      currentFrontendRuntimeMode: "orchestrated_gui",
      setFrontendRuntimeMode: (value) => writes.push(value),
      currentDirectMeshEndpointsText: "",
      setDirectMeshEndpointsText: (value) => writes.push(value),
      setDirectMeshSelectionMode: (value) => writes.push(value),
      refreshHealth: async () => undefined,
      refreshJobHistory: async () => undefined,
      refreshResults: async () => undefined,
      refreshProjects: async () => undefined,
      refreshSecurityEvents: async () => undefined,
    });

  return { invoke, state, writes };
}

test("a rejected direct switch cannot partially apply preferences or select an Agent", async () => {
  const patch = {
    language: "zh",
    theme: "linen",
    frontendRuntimeMode: "direct_mesh_gui",
    directMeshEndpointsText: "127.0.0.1:5001",
    directMeshSelectionMode: "healthiest",
  };
  for (const conflict of ["multi-cluster exposure", "mixed runtime modes"] as const) {
    const { invoke, writes } = createNavigationHarness(conflict);
    await assert.rejects(invoke("settings/patch", patch), new RegExp(conflict));
    assert.deepEqual(writes, []);
    const reply = await invoke("settings/patch", { frontendRuntimeMode: "orchestrated_gui" });
    assert.equal(reply?.frontendRuntimeMode, "orchestrated_gui");
  }
  const { invoke, writes } = createNavigationHarness();
  await assert.rejects(
    invoke("settings/patch", { ...patch, directMeshEndpointsText: " ,\n " }),
    /direct_mesh_requires_declared_endpoints/,
  );
  await assert.rejects(
    invoke("settings/patch", { ...patch, frontendRuntimeMode: "not-a-mode" }),
    /Invalid frontendRuntimeMode/,
  );
  assert.deepEqual(writes, []);
  const reply = await invoke("settings/patch", patch);
  assert.equal(reply?.frontendRuntimeMode, patch.frontendRuntimeMode);
  assert.deepEqual(writes.sort(), Object.values(patch).sort());
});

test("script navigation treats Store and Workflow tabs as first-class destinations", async () => {
  const harness = createNavigationHarness();

  const storeResult = await harness.invoke("nav/setSidebarSection", { section: "store" });
  assert.equal(harness.state.sidebarSection, "store");
  assert.equal(storeResult?.section, "store");

  const workflowResult = await harness.invoke("nav/setTabs", { workflowPanelTab: "builder" });
  assert.equal(harness.state.workflowPanelTab, "builder");
  assert.equal((workflowResult?.tabs as Record<string, unknown>).workflowPanelTab, "builder");
});

test("script navigation rejects invalid destinations instead of reporting false success", async () => {
  const harness = createNavigationHarness();

  await assert.rejects(
    () => harness.invoke("nav/setSidebarSection", { section: "missing" }),
    /Invalid section: missing/u,
  );
  await assert.rejects(
    () => harness.invoke("nav/setTabs", { workflowPanelTab: "missing" }),
    /Invalid workflowPanelTab: missing/u,
  );
  await assert.rejects(
    () => harness.invoke("nav/setStudyKind", { studyKind: "missing" }),
    /Invalid studyKind: missing/u,
  );
  await assert.rejects(
    () => harness.invoke("nav/setTabs", {}),
    /requires at least one supported tab value/u,
  );
  assert.deepEqual(harness.state, {
    sidebarSection: "model",
    workflowPanelTab: "overview",
  });
});
