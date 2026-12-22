import test from "node:test";
import assert from "node:assert/strict";

import { buildWorkbenchFlowComposition } from "../../src/components/workbench/workbench-flow-composition.ts";
import { createWorkbenchAdminRecordMutations } from "../../src/components/workbench/workbench-admin-record-mutations.ts";
import { createWorkbenchFeedback } from "../../src/components/workbench/workbench-feedback.ts";

const editorHistory = { handleUndo() {}, handleRedo() {} };

// These wiring tests supply only the ports under test, not React's entire mounted state.
function buildTestFlow({ session, ...ports }: Record<string, unknown> & { session: Record<string, unknown> }) {
  const input = {
    runtime: {}, study: {}, services: {},
    session: { workflowController: {}, adminSecurityState: {}, jobHistoryController: {}, ...session },
    ...ports,
  };
  return buildWorkbenchFlowComposition(input as unknown as Parameters<typeof buildWorkbenchFlowComposition>[0]);
}

test("flow composition wires project exports from the project storage controller", () => {
  const downloadProjectBundleJson = async () => {};
  const downloadProjectBundleZip = async () => {};
  const composition = buildTestFlow({
    interactionControllers: {
      assistantAudit: {},
      editorHistory,
      uiActionController: {},
      toggleImmersiveViewport: () => {},
    },
    session: {
      projectFlows: {
        adminDataEffects: {},
        projectStorageController: {
          downloadProjectBundleJson,
          downloadProjectBundleZip,
          openModelVersionById: async () => ({ ok: true }),
        },
      },
    },
    shellState: { languagePacks: [] },
    studyResultDerived: {},
    workspaceState: {},
  });

  assert.equal(composition.downloadProjectBundleJson, downloadProjectBundleJson);
  assert.equal(composition.downloadProjectBundleZip, downloadProjectBundleZip);
});

test("flow composition preserves selected admin records and editing drafts", () => {
  const adminRecordMutations = createWorkbenchAdminRecordMutations(() => {});
  const feedback = createWorkbenchFeedback();
  const cancelJob = async () => ({ job: { job_id: "selected", status: "cancelled", progress: 0 } });
  const source = { isCurrent: () => true };
  const composition = buildTestFlow({
    services: { cancelJob },
    interactionControllers: {
      assistantAudit: {},
      editorHistory,
      uiActionController: {},
      toggleImmersiveViewport: () => {},
    },
    session: {
      projectFlows: { adminDataEffects: {}, projectStorageController: {} },
      adminJobRecordSource: source, adminResultRecordSource: source,
      jobHistoryController: { selectedAdminJobId: "job-qualification" },
      adminSecurityState: {
        adminRecordMutations,
        adminJobDraftSource: source, adminResultDraftSource: source,
        adminJobMessage: "job message",
        adminJobProjectId: "project-qualification",
        adminJobModelVersionId: "version-qualification",
        adminJobCaseId: "case-qualification",
        selectedAdminResultJobId: "result-qualification",
        adminResultDraft: '{"metric":42}',
      },
    },
    shellState: { languagePacks: [] },
    studyResultDerived: {},
    workspaceState: { feedback },
  });

  assert.equal(composition.selectedAdminJobId, "job-qualification");
  assert.equal(composition.adminJobMessage, "job message");
  assert.equal(composition.adminJobProjectId, "project-qualification");
  assert.equal(composition.adminJobModelVersionId, "version-qualification");
  assert.equal(composition.adminJobCaseId, "case-qualification");
  assert.equal(composition.selectedAdminResultJobId, "result-qualification");
  assert.equal(composition.adminResultDraft, '{"metric":42}');
  assert.equal(composition.adminRecordMutations, adminRecordMutations);
  assert.equal(composition.cancelJob, cancelJob);
  assert.equal(composition.feedback, feedback);
  assert.equal(composition.adminJobRecordSource, source);
  assert.equal(composition.adminJobDraftSource, source);
  assert.equal(composition.adminResultRecordSource, source);
  assert.equal(composition.adminResultDraftSource, source);
});

test("flow composition connects project, model, selection and recovery dependencies to PWDT", () => {
  const workspaceState = {
    projects: [{ project_id: "project-a" }],
    modelVersions: [{ version_id: "version-a", project_id: "project-a", model_id: "model-a" }],
    selectedModelId: "model-a",
    setSelectedProjectId: () => {},
    setSelectedTruss3dNodes: () => {},
    setSystemAlerts: () => {},
    resetActiveResult: () => {},
  };
  const services = {
    projectLibraryBackendService: { createProject: async () => ({}) },
  };
  const openWorkspaceStudy = () => {};
  const composition = buildTestFlow({
    services, openWorkspaceStudy,
    workspaceState,
    interactionControllers: { assistantAudit: {}, editorHistory, uiActionController: {} },
    session: { projectFlows: { adminDataEffects: {}, projectStorageController: {} } },
    shellState: { languagePacks: [] }, studyResultDerived: {},
  });
  for (const [name, value] of Object.entries({ ...services, openWorkspaceStudy, ...workspaceState, ...editorHistory })) {
    assert.equal(composition[name as keyof typeof composition], value, `${name} must reach the action controller`);
  }
});

test("reading automation state does not invoke an action, update the UI or contact a service", () => {
  const notAnAction = () => assert.fail("snapshot requested an effect");
  const ports = buildTestFlow({
    workspaceState: {
      studyKind: "beam_1d", selectedProjectId: null, selectedTruss3dNodes: [], memberDraftNodes: [],
      setMessage: notAnAction, projects: [], resultRecords: [],
    },
    session: {
      projectFlows: { adminDataEffects: {}, projectStorageController: { saveModelVersion: notAnAction } },
      workflowController: { workflowPanelTab: "builder", runWorkflowDraft: notAnAction },
    },
    interactionControllers: { editorHistory, assistantAudit: {}, uiActionController: {} },
    shellState: { languagePacks: [] }, studyResultDerived: { hasAnyResult: true },
    services: { cancelJob: notAnAction, assistantPlanProvider: notAnAction, resolveTruss2dJobInput: notAnAction },
  });
  const state = ports.getScriptSnapshot();
  assert.equal(state.workflowPanelTab, "builder");
  assert.equal(state.studyKind, "beam_1d");
  assert.equal(state.hasResult, true);
});
