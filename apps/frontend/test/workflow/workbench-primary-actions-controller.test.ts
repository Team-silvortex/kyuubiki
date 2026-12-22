import test from "node:test";
import assert from "node:assert/strict";

import { refreshWorkbenchResults } from "../../src/components/workbench/workbench-admin-result-controller.ts";
import { createWorkbenchPrimaryActionsController } from "../../src/components/workbench/workbench-primary-actions-controller.ts";
import { createWorkbenchStudyObserver } from "../../src/lib/workbench/study-observation.ts";
import { createWorkbenchProjectContext } from "../../src/lib/workbench/project-context.ts";
import { historyEffects, historyResult } from "../support/history-result-fixture.ts";
import { cancelWorkbenchJob } from "../../src/components/workbench/workbench-job-history-controller.ts";
import { createWorkbenchAdminRecordMutations } from "../../src/components/workbench/workbench-admin-record-mutations.ts";
import { createWorkbenchFeedback, withWorkbenchFeedbackInvalidation } from "../../src/components/workbench/workbench-feedback.ts";

function controllerDeps(overrides: Record<string, unknown> = {}) {
  const source = { isCurrent: () => true };
  const deps = {
    language: "en",
    adminJobRecordSource: source, adminJobDraftSource: source,
    adminResultRecordSource: source, adminResultDraftSource: source,
    feedback: createWorkbenchFeedback(),
    projectContext: createWorkbenchProjectContext({ projectId: "project", modelId: "model", versionId: "version" }),
    directMeshEndpointsText: "agent:5001",
    directMeshSelectionMode: "healthiest",
    frontendRuntimeMode: "direct_mesh_gui",
    jobPollTokenRef: createWorkbenchStudyObserver(),
    resultRefreshSeqRef: { current: 0 },
    setResultReadPending: () => {},
    setRuntimeRecovery: () => {},
    setResultRecords: () => {},
    setSelectedAdminResultJobId: () => {},
    adminDataBackendService: { fetchResults: async () => ({ results: [] }) },
    adminRecordMutations: createWorkbenchAdminRecordMutations(() => {}),
    cancelJob: async () => ({ job: { job_id: "selected", status: "cancelled", progress: 0 } }),
    refreshJobHistory: async () => {},
    runBackendService: {
      fetchJob: async () => { throw new Error("not used"); },
      submitRun: async () => ({
        backend: "direct_mesh" as const,
        envelope: {
          direct_mesh: { endpoint: "agent:5001", progress_frames: [], strategy: "healthiest" as const },
          job: {
            job_id: "job-primary",
            status: "completed" as const,
            worker_id: "worker-a",
            progress: 1,
          },
          result: {},
        },
      }),
    },
    setDirectMeshExecution: () => {},
    setJob: () => {},
    setMessage: () => {},
    setResult: () => {},
    setSystemAlerts: () => {},
    startTransition: (callback: () => void) => callback(),
    studyKind: "truss_2d",
    t: {
      directMeshCompleted: "direct complete",
      directMeshEndpointsHelp: "endpoints required",
      dispatching: "dispatching",
      initialFailed: "run failed",
      pollingDetached: "polling detached",
      precheckPrefix: "precheck failed",
      requestTimedOut: "request timed out",
    },
    trussDiagnostics: null,
    ...overrides,
  } as unknown as Parameters<typeof createWorkbenchPrimaryActionsController>[0];
  deps.refreshResults ??= () => refreshWorkbenchResults({ ...deps, resultScopeLabel: deps.t.results });
  deps.resetActiveResult ??= () => {
    deps.jobPollTokenRef.current++;
    deps.setResult(null);
    deps.setJob(null);
  };
  return deps;
}

for (const studyKind of ["truss_2d", "plane_triangle_2d", "plane_quad_2d"]) {
  test(`${studyKind} regeneration replaces only a valid mesh and exports committed properties`, () => {
    const truss = studyKind === "truss_2d";
    const parametric = { bays: 3, span: 0.04023, height: 0.01537, area: 5e-7, loadY: -1, youngsModulusGpa: 0.045123 };
    const panelParametric = { ...parametric, width: parametric.span, divisionsX: 4, divisionsY: 3, thickness: 0.00035, poissonRatio: -0.22 };
    const calls: string[] = [];
    const noop = () => {};
    let exported: string | undefined;
    const deps = controllerDeps({
      studyKind, parametric, panelParametric, activeMaterial: "210",
      recordHistory: () => calls.push("history"), setStudyKind: noop,
      setSelectedNode: noop, setSelectedElement: noop, setSelectedModelId: noop, setSelectedVersionId: noop,
      setModelVersions: noop, setMemberDraftNodes: noop, setLoadedModelName: noop, setSidebarSection: noop,
      setActiveMaterial: (v: string) => { deps.activeMaterial = v; },
      setTrussModel: (v: typeof deps.trussModel) => { deps.trussModel = v; calls.push("mesh"); },
      setPlaneModel: (v: typeof deps.planeModel) => { deps.planeModel = v; calls.push("mesh"); },
      setJob: (value: unknown) => { assert.equal(value, null); calls.push("job cleared"); },
      setResult: (value: unknown) => { assert.equal(value, null); calls.push("result cleared"); },
      round: Math.round, downloadTextFile: (_name: string, json: string) => { exported = json; },
    });
    const controller = createWorkbenchPrimaryActionsController(deps);
    const generate = truss ? controller.generateModel : controller.generatePanelModel;
    const input = truss ? parametric : panelParametric;
    input.height = 0;
    assert.throws(generate, /height/);
    assert.deepEqual(calls, []);
    input.height = 0.01537;
    generate();
    assert.deepEqual(calls, ["history", "mesh", "result cleared", "job cleared"]);
    parametric.youngsModulusGpa = 999; // An unapplied editor draft must not leak into exports.
    controller.downloadModel();
    const saved = JSON.parse(exported!);
    assert.equal(saved.material, "custom");
    assert.equal(saved.youngs_modulus_gpa, 0.045123);
    assert.equal(saved.elements[0].youngs_modulus, saved.materials[0].youngs_modulus);
  });
}

test("selected cancellation needs the verified record, not an editor draft or live observation", async () => {
  const calls: string[] = [], transitions: Promise<void>[] = [];
  const controller = createWorkbenchPrimaryActionsController(controllerDeps({
    selectedAdminJobId: "selected", adminJobDraftSource: null,
    cancelJob: async (id: string) => { calls.push(id); return { job: { job_id: id, status: "cancelled", progress: 0 } }; },
    setJob: () => assert.fail("a historical record does not own the live job"),
    setResult: () => assert.fail("a historical record does not own the live preview"),
    refreshJobHistory: async () => { calls.push("history"); },
    startTransition: (callback: () => Promise<void>) => { transitions.push(callback()); },
  }));
  controller.cancelSelectedAdminJob();
  await Promise.all(transitions);
  assert.deepEqual(calls, ["selected", "history"]);
});

for (const blockedAction of ["cancelSelectedAdminJob", "saveAdminJobRecord", "deleteAdminJobRecord", "saveAdminResultRecord", "deleteAdminResultRecord"] as const) {
  test(`pending selected cancellation suppresses ${blockedAction} for its shared parent through refresh`, async () => {
    const writes: string[] = [], messages: string[] = [], transitions: Promise<void>[] = [], pending: string[][] = [];
    const feedback = createWorkbenchFeedback();
    let release!: () => void, reached!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const reading = new Promise<void>((resolve) => { reached = resolve; });
    const forbidden = async () => { assert.fail("same-parent writes cannot bypass pending cancellation"); };
    const controller = createWorkbenchPrimaryActionsController(controllerDeps({
      selectedAdminJobId: "selected", selectedAdminResultJobId: "selected", adminResultDraft: "{}", feedback,
      adminRecordMutations: createWorkbenchAdminRecordMutations((ids) => pending.push(ids)),
      cancelJob: async (id: string) => { writes.push(id); return { job: { job_id: id, status: "cancelled", progress: 0 } }; },
      refreshJobHistory: async () => { reached(); await gate; },
      adminDataBackendService: { updateJob: forbidden, deleteJob: forbidden, updateResult: forbidden, deleteResult: forbidden },
      setMessage: withWorkbenchFeedbackInvalidation(feedback, (value: string) => messages.push(value)),
      startTransition: (callback: () => Promise<void>) => { transitions.push(callback()); },
      t: { jobCancelled: "cancelled", initialFailed: "failed" },
    }));
    controller.cancelSelectedAdminJob();
    await reading;
    controller[blockedAction]();
    assert.deepEqual(pending.at(-1), ["selected"]);
    release();
    await Promise.all(transitions);
    assert.deepEqual(writes, ["selected"]);
    assert.deepEqual(messages, ["cancelled"], "a suppressed duplicate must not invalidate accepted feedback");
    assert.deepEqual(pending.at(-1), []);
  });
}

test("selected cancellation captures feedback before its queued write", async () => {
  const feedback = createWorkbenchFeedback(), messages: string[] = [], transitions: Promise<void>[] = [];
  let writes = 0;
  const setMessage = withWorkbenchFeedbackInvalidation(feedback, (value: string) => messages.push(value));
  const controller = createWorkbenchPrimaryActionsController(controllerDeps({
    feedback, setMessage, selectedAdminJobId: "selected",
    cancelJob: async () => { writes += 1; return { job: { job_id: "selected", status: "cancelled", progress: 0 } }; },
    startTransition: (callback: () => Promise<void>) => { transitions.push(callback()); },
  }));
  controller.cancelSelectedAdminJob();
  setMessage("newer feedback before cancellation starts");
  await Promise.all(transitions);
  assert.equal(writes, 1);
  assert.deepEqual(messages, ["newer feedback before cancellation starts"]);
});

for (const action of ["saveAdminJobRecord", "deleteAdminJobRecord", "saveAdminResultRecord", "deleteAdminResultRecord"] as const) {
  for (const failure of ["record-missing", "draft-missing", "draft-mismatch", "stale-authority", "unreadable-source"] as const) {
    test(`${action} blocks ${failure} before every backend write or follow-up read`, async () => {
      const messages: string[] = [], transitions: Promise<void>[] = [];
      const reject = async () => { assert.fail("unverified origin cannot authorize backend work"); };
      const deps = controllerDeps({
        selectedAdminJobId: "selected", selectedAdminResultJobId: "selected", adminResultDraft: "{}",
        setMessage: (message: string) => messages.push(message),
        startTransition: (callback: () => Promise<void>) => { transitions.push(callback()); },
        refreshJobHistory: reject,
        removeConfirmedJobRecord: () => assert.fail("no deletion was confirmed"),
        adminDataBackendService: { updateJob: reject, deleteJob: reject, updateResult: reject, deleteResult: reject, fetchResults: reject },
      });
      const recordKey = action.includes("Job") ? "adminJobRecordSource" : "adminResultRecordSource";
      const draftKey = action.includes("Job") ? "adminJobDraftSource" : "adminResultDraftSource";
      if (failure === "record-missing") deps[recordKey] = null;
      if (failure === "draft-missing") deps[draftKey] = null;
      if (failure === "draft-mismatch") deps[draftKey] = { isCurrent: () => true };
      if (failure === "stale-authority") deps[recordKey]!.isCurrent = () => false;
      if (failure === "unreadable-source") deps[recordKey]!.isCurrent = () => { throw new Error("source unreadable"); };
      createWorkbenchPrimaryActionsController(deps)[action]();
      await Promise.all(transitions);
      assert.deepEqual(messages, ["The record source changed. Refresh before changing this record. Refresh replaces drafts from the previous source."]);
    });
  }
  test(`${action} captures feedback at acceptance before its queued write starts`, async () => {
    const feedback = createWorkbenchFeedback();
    const messages: string[] = [];
    const transitions: Promise<void>[] = [];
    let writes = 0;
    const write = async () => { writes += 1; };
    const setMessage = withWorkbenchFeedbackInvalidation(feedback, (message: string) => messages.push(message));
    const controller = createWorkbenchPrimaryActionsController(controllerDeps({
      feedback, setMessage,
      selectedAdminJobId: "selected", selectedAdminResultJobId: "selected", adminResultDraft: "{}",
      removeConfirmedJobRecord: () => {}, downloadTextFile: () => {},
      adminDataBackendService: { updateJob: write, deleteJob: write, updateResult: write, deleteResult: write,
        fetchResults: async () => ({ results: [] }) },
      startTransition: (callback: () => Promise<void>) => { transitions.push(callback()); },
      t: { jobSaved: "saved", jobDeleted: "deleted", resultSaved: "saved", resultDeleted: "deleted", initialFailed: "failed" },
    }));
    controller[action]();
    setMessage("new feedback before the queued write starts");
    await Promise.all(transitions);
    assert.equal(writes, 1, "feedback invalidation does not cancel an accepted write");
    assert.deepEqual(messages, ["new feedback before the queued write starts"]);
  });
  for (const failed of [false, true]) {
    test(`${action} tracks one shared async transition through ${failed ? "write rejection" : "follow-up reads"}`, async () => {
      let release!: () => void;
      const gate = new Promise<void>((resolve) => { release = resolve; });
      const transitions: Promise<void>[] = [], pending: string[][] = [];
      const writes: string[] = [], messages: string[] = [];
      const scope = createWorkbenchAdminRecordMutations((ids) => pending.push(ids));
      const write = async () => { writes.push(action); if (failed) { await gate; throw new Error("write unavailable"); } };
      const deps = controllerDeps({
        adminRecordMutations: scope,
        selectedAdminJobId: "selected", selectedAdminResultJobId: "selected",
        adminJobMessage: "reviewed", adminJobProjectId: "project", adminJobModelVersionId: "version", adminJobCaseId: "case",
        adminResultDraft: "{}", downloadTextFile: () => {}, removeConfirmedJobRecord: () => {},
        adminDataBackendService: { updateJob: write, deleteJob: write, updateResult: write, deleteResult: write,
          fetchResults: async () => { await gate; return { results: [] }; } },
        refreshJobHistory: async () => { await gate; },
        setMessage: (message: string) => messages.push(message),
        startTransition: (callback: () => Promise<void>) => {
          assert.deepEqual(pending[0], ["selected"], "the reservation must publish before React starts a transition");
          const operation = callback();
          assert.ok(operation instanceof Promise, "React must receive the async operation, not a discarded promise");
          transitions.push(operation);
        },
        t: { jobSaved: "saved", jobDeleted: "deleted", resultSaved: "saved", resultDeleted: "deleted", initialFailed: "failed" },
      });
      const controller = createWorkbenchPrimaryActionsController(deps);
      controller[action]();
      controller[action]();
      // Recreating the controller or switching Job/Result preserves the workspace reservation.
      const replacement = createWorkbenchPrimaryActionsController(deps);
      replacement[action.includes("Job") ? "deleteAdminResultRecord" : "deleteAdminJobRecord"]();
      await new Promise((resolve) => setImmediate(resolve));
      assert.deepEqual(writes, [action]);
      assert.deepEqual(pending, [["selected"]]);
      assert.deepEqual(messages, []);
      release();
      await Promise.all(transitions);
      assert.deepEqual(writes, [action]);
      assert.deepEqual(messages, [failed ? "write unavailable" : action.startsWith("save") ? "saved" : "deleted"]);
      assert.deepEqual(pending.at(-1), []);
    });
  }
  test(`${action} without selection starts no transition or mutation`, () => {
    createWorkbenchPrimaryActionsController(controllerDeps({ selectedAdminJobId: null, selectedAdminResultJobId: null,
      startTransition: () => { assert.fail("nothing selected"); } }))[action]();
  });
}

test("primary run action remains awaitable through a React transition", async () => {
  let release!: () => void;
  let settled = false;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const controller = createWorkbenchPrimaryActionsController(controllerDeps({
    runBackendService: {
      fetchJob: async () => { throw new Error("not used"); },
      submitRun: async () => {
        await gate;
        return controllerDeps().runBackendService!.submitRun({} as never);
      },
    },
  }));
  const operation = controller.runAnalysis();
  void operation.then(() => { settled = true; });

  await Promise.resolve();
  assert.equal(settled, false);
  release();
  const result = await operation;
  assert.equal(result.ok, true);
  if (!("jobId" in result)) assert.fail("run outcome must expose its job id");
  assert.equal(result.jobId, "job-primary");
});

test("queued invalid result draft cannot replace feedback published after acceptance", async () => {
  const feedback = createWorkbenchFeedback();
  const messages: string[] = [];
  const transitions: Promise<void>[] = [];
  const setMessage = withWorkbenchFeedbackInvalidation(feedback, (message: string) => messages.push(message));
  const controller = createWorkbenchPrimaryActionsController(controllerDeps({
    feedback, setMessage, selectedAdminResultJobId: "selected", adminResultDraft: "{",
    t: { invalidJson: "invalid JSON" },
    adminDataBackendService: { updateResult: async () => assert.fail("invalid draft must not write") },
    startTransition: (callback: () => Promise<void>) => { transitions.push(callback()); },
  }));
  controller.saveAdminResultRecord();
  setMessage("newer feedback");
  await Promise.all(transitions);
  assert.deepEqual(messages, ["newer feedback"]);
});

test("primary run action converts backend errors into explicit failures", async () => {
  const messages: string[] = [];
  const controller = createWorkbenchPrimaryActionsController(controllerDeps({
    runBackendService: {
      fetchJob: async () => { throw new Error("not used"); },
      submitRun: async () => { throw new Error("backend unavailable"); },
    },
    setMessage: (message: string) => messages.push(message),
  }));

  const result = await controller.runAnalysis();
  assert.equal(result.ok, false);
  if (result.ok) assert.fail("backend failure must not report success");
  assert.equal(result.error.message, "backend unavailable");
  assert.deepEqual(messages, ["Direct mesh …", "backend unavailable"]);
});

test("a mismatched checkpoint explains how to run the edited model instead of silently retrying", async () => {
  for (const [language, hint] of [["en", /Save a new version or reload/], ["zh", /保存新版本.*重新载入/]] as const) {
    let submissions = 0;
    const messages: string[] = [];
    const result = await createWorkbenchPrimaryActionsController(controllerDeps({
      language, frontendRuntimeMode: "orchestrated_gui", selectedVersionId: "saved",
      setMessage: (message: string) => messages.push(message),
      runBackendService: { submitRun: async () => {
        submissions++;
        throw new Error(":model_version_input_mismatch");
      } },
    })).runAnalysis();
    if (result.ok) assert.fail("version conflict was ignored");
    assert.equal(submissions, 1);
    assert.match(result.error.message, hint);
    assert.equal(messages.at(-1), result.error.message);
  }
});

for (const failed of [false, true]) {
  test(`superseded primary run ${failed ? "failure" : "success"} cannot replace restored feedback`, async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const token = createWorkbenchStudyObserver();
    const writes: unknown[] = [];
    const controller = createWorkbenchPrimaryActionsController(controllerDeps({
      jobPollTokenRef: token,
      setJob: (value: unknown) => writes.push(value), setResult: (value: unknown) => writes.push(value),
      setMessage: (value: unknown) => writes.push(value), setSystemAlerts: (value: unknown) => writes.push(value),
      runBackendService: {
        fetchJob: async () => { throw new Error("not used"); },
        submitRun: async () => {
          await gate;
          if (failed) throw new Error("previous run unavailable");
          return controllerDeps().runBackendService!.submitRun({} as never);
        },
      },
    }));
    const operation = controller.runAnalysis();
    token.current += 1;
    writes.length = 0;
    release();
    const outcome = await operation;
    assert.equal(outcome.ok, false);
    assert.deepEqual(writes, []);
  });
}

for (const mode of ["submitted", "rejected", "polled", "queued"] as const) {
  test(`a ${mode} run cannot reclaim the editor after an A -> B -> A binding change`, async () => {
    const initial = { projectId: "project", modelId: "model", versionId: "version" };
    const context = createWorkbenchProjectContext(initial);
    const writes: unknown[] = [];
    let dispatch!: () => void;
    let release!: () => void;
    let started!: () => void;
    const pending = new Promise<void>(resolve => { started = resolve; });
    const gate = new Promise<void>(resolve => { release = resolve; });
    let submissions = 0;
    const write = (value: unknown) => writes.push(value);
    const deps = controllerDeps({
      selectedProjectId: initial.projectId, selectedVersionId: initial.versionId,
      projectContext: context,
      startTransition: (submit: () => void) => { dispatch = submit; },
      setMessage: write, setJob: write, setResult: write, setSystemAlerts: write,
      runBackendService: {
        submitRun: async () => {
          submissions++;
          if (mode === "polled") return { backend: "orchestrated", envelope: { job: { job_id: "old", status: "queued" } } };
          started();
          await gate;
          if (mode === "rejected") throw new Error("previous project failed");
          return controllerDeps().runBackendService!.submitRun({} as never);
        },
        fetchJob: async () => {
          started();
          await gate;
          return { job: { job_id: "old", status: "completed" }, result: { stale: true } };
        },
      },
    });
    const waiting = createWorkbenchPrimaryActionsController(deps).runAnalysis();
    if (mode !== "queued") {
      dispatch();
      await pending;
    }
    context.update({ ...initial, versionId: "other-version" });
    context.update(initial);
    writes.length = 0;
    if (mode === "queued") dispatch();
    release();
    const outcome = await waiting;
    if (outcome.ok) assert.fail("superseded run reported success");
    assert.equal(outcome.error.name, "WorkbenchRunSuperseded");
    assert.deepEqual(writes, []);
    assert.equal(submissions, mode === "queued" ? 0 : 1);
  });
}

test("a library intent without a binding change leaves an unchanged solve observable", async () => {
  const context = createWorkbenchProjectContext({ projectId: "project", modelId: "model", versionId: "version" });
  const deps = controllerDeps({
    projectContext: context,
    runBackendService: {
      submitRun: async () => {
        context.begin();
        context.update(context.current());
        return controllerDeps().runBackendService!.submitRun({} as never);
      },
    },
  });
  assert.equal((await createWorkbenchPrimaryActionsController(deps).runAnalysis()).ok, true);
});

test("a superseded solver yields to an edited model without releasing its replacement's lock", async () => {
  const token = createWorkbenchStudyObserver();
  const releases: Array<() => void> = [];
  const deps = controllerDeps({
    jobPollTokenRef: token,
    runBackendService: {
      submitRun: async () => {
        await new Promise<void>(resolve => releases.push(resolve));
        return controllerDeps().runBackendService!.submitRun({} as never);
      },
    },
  });
  const run = () => createWorkbenchPrimaryActionsController(deps).runAnalysis();
  async function assertLocked() {
    const duplicate = await run();
    if (duplicate.ok) assert.fail("duplicate dispatch");
    assert.match(duplicate.error.message, /WORKBENCH_RUN_IN_FLIGHT/);
  }

  const old = run();
  await assertLocked();
  token.current += 1; // resetActiveResult after a manual edit
  const replacement = run();
  try {
    assert.equal(releases.length, 2);
    await assertLocked();
    releases[0]();
    assert.equal((await old).ok, false);
    await assertLocked();
    releases[1]();
    assert.equal((await replacement).ok, true);
    assert.equal(releases.length, 2);
  } finally {
    for (const release of releases) release();
  }
});

test("primary run cannot report owned completion after result refresh is superseded", async () => {
  const token = createWorkbenchStudyObserver();
  const controller = createWorkbenchPrimaryActionsController(controllerDeps({
    jobPollTokenRef: token,
    resultRefreshSeqRef: { current: 0 },
    setResultRecords: () => {}, setSelectedAdminResultJobId: () => {},
    adminDataBackendService: { fetchResults: async () => { token.current += 1; return { results: [] }; } },
    runBackendService: {
      submitRun: async () => ({ backend: "orchestrated", envelope: { job: { job_id: "archive-job", status: "queued" } } }),
      fetchJob: async () => ({ job: { job_id: "archive-job", status: "completed" }, result: {} }),
    },
  }));
  const result = await controller.runAnalysis();
  assert.equal(result.ok, false);
  if (result.ok) assert.fail("a replaced run must not continue a recipe");
  assert.match(result.error.message, /superseded/u);
});

for (const replacement of ["job", "workspace"]) {
  for (const failed of [false, true]) {
    test(`history open ${failed ? "failure" : "success"} cannot overwrite a newer ${replacement}`, async () => {
      let release!: () => void;
      const gate = new Promise<void>((resolve) => { release = resolve; });
      const { effects, writes } = historyEffects();
      const projectContext = createWorkbenchProjectContext({ projectId: "project", modelId: "model", versionId: "version" });
      const controller = createWorkbenchPrimaryActionsController(controllerDeps({ ...effects, projectContext,
        setSelectedModelId: (value: unknown) => writes.push(["model", value]),
        setSelectedVersionId: (value: unknown) => writes.push(["version", value]),
        setModelVersions: (value: unknown) => writes.push(["versions", value]),
        setSelectedNode: () => {}, setSelectedElement: () => {}, setMemberDraftNodes: () => {}, setLoadedModelName: () => {},
        adminDataBackendService: { fetchJob: async (id: string) => {
          if (id === "old") { await gate; if (failed) throw new Error("old history unavailable"); }
          return { job: { job_id: id, status: "completed", progress: 1 }, result: historyResult("heat_bar_1d") };
        } },
      }));
      const older = controller.openHistoryJob("old");
      if (replacement === "job") await controller.openHistoryJob("new");
      else projectContext.begin();
      await new Promise((resolve) => setImmediate(resolve));
      writes.length = 0;
      release();
      await older;
      await new Promise((resolve) => setImmediate(resolve));
      assert.deepEqual(writes, []);
    });
  }
}

test("history open remains awaitable and rejects a mismatched response before replacing content", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let settled = false;
  const { effects, writes } = historyEffects();
  const controller = createWorkbenchPrimaryActionsController(controllerDeps({ ...effects,
    adminDataBackendService: { fetchJob: async () => {
      await gate;
      return { job: { job_id: "wrong", status: "completed", progress: 1 }, result: historyResult("heat_bar_1d") };
    } },
  }));
  const opening = controller.openHistoryJob("requested");
  void opening.then(() => { settled = true; });
  await Promise.resolve();
  assert.equal(settled, false);
  release();
  const outcome = await opening;
  assert.equal(outcome.ok, false);
  if (outcome.ok) assert.fail("a mismatched archive is not a successful open");
  assert.match(outcome.error.message, /HISTORY_RESULT_INVALID/u);
  assert.deepEqual(writes.map(([key]) => key), ["setMessage"]);
});

for (const phase of ["submission", "polling"]) {
  for (const failure of ["network", "identity", "result"]) {
    test(`failed history ${failure} preserves the original ${phase} without resubmitting`, async () => {
      let release!: () => void;
      let reached!: () => void;
      const gate = new Promise<void>((resolve) => { release = resolve; });
      const pending = new Promise<void>((resolve) => { reached = resolve; });
      const token = createWorkbenchStudyObserver();
      const writes: unknown[] = [];
      const result = historyResult("heat_bar_1d");
      let submissions = 0;
      const controller = createWorkbenchPrimaryActionsController(controllerDeps({
        jobPollTokenRef: token, resultRefreshSeqRef: { current: 0 },
        setResultRecords: () => {}, setSelectedAdminResultJobId: () => {},
        setJob: (value: unknown) => writes.push(value), setResult: (value: unknown) => writes.push(value),
        adminDataBackendService: {
          fetchResults: async () => ({ results: [] }),
          fetchJob: async () => {
            if (failure === "network") throw new Error("archive unavailable");
            return { job: { job_id: failure === "identity" ? "wrong" : "archive", status: "completed" },
              result: failure === "result" ? { input: null } : result };
          },
        },
        runBackendService: {
          submitRun: async () => {
            submissions += 1;
            if (phase === "submission") { reached(); await gate; }
            return { backend: "orchestrated", envelope: { job: { job_id: "live", status: "queued" } } };
          },
          fetchJob: async () => {
            if (phase === "polling") { reached(); await gate; }
            return { job: { job_id: "live", status: "completed" }, result };
          },
        },
      }));
      const running = controller.runAnalysis();
      await pending;
      const observation = token.current;
      const opened = await controller.openHistoryJob("archive");
      const afterOpen = token.current;
      release();
      const completed = await running;
      assert.equal(opened.ok, false);
      assert.equal(afterOpen, observation, "a failed read must not stop the live observation");
      assert.equal(completed.ok, true);
      assert.equal(submissions, 1);
      assert.equal(writes.at(-1), result);
    });
  }
}

for (const failed of [false, true]) {
  test(`a new run supersedes pending history ${failed ? "failure" : "success"}`, async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const { effects, writes } = historyEffects();
    const controller = createWorkbenchPrimaryActionsController(controllerDeps({ ...effects,
      adminDataBackendService: { fetchJob: async () => {
        await gate;
        if (failed) throw new Error("archive unavailable");
        return { job: { job_id: "archive", status: "completed" }, result: historyResult("heat_bar_1d") };
      } },
    }));
    const opening = controller.openHistoryJob("archive");
    assert.equal((await controller.runAnalysis()).ok, true);
    writes.length = 0;
    release();
    assert.equal((await opening).ok, false);
    assert.deepEqual(writes, []);
  });
}

for (const first of ["history", "cancellation"]) {
  for (const failed of [false, true]) {
    test(`concurrent history ${failed ? "failure" : "success"} and ${first}-first cancellation keep observation ownership`, async () => {
      let releaseHistory!: () => void;
      let releaseCancel!: () => void;
      const historyGate = new Promise<void>((resolve) => { releaseHistory = resolve; });
      const cancelGate = new Promise<void>((resolve) => { releaseCancel = resolve; });
      const token = createWorkbenchStudyObserver();
      const { effects, writes } = historyEffects();
      const controller = createWorkbenchPrimaryActionsController(controllerDeps({ ...effects,
        jobPollTokenRef: token,
        setSelectedModelId: () => {}, setSelectedVersionId: () => {}, setModelVersions: () => {},
        setSelectedNode: () => {}, setSelectedElement: () => {}, setMemberDraftNodes: () => {}, setLoadedModelName: () => {},
        adminDataBackendService: { fetchJob: async () => {
          await historyGate;
          if (failed) throw new Error("archive unavailable");
          return { job: { job_id: "archive", status: "completed" }, result: historyResult("heat_bar_1d") };
        } },
      }));
      const cancelling = cancelWorkbenchJob({
        jobId: "live", jobPollTokenRef: token, setJob: effects.setJob, setResult: effects.setResult, setMessage: effects.setMessage,
        refreshJobHistory: async () => {}, labels: { jobCancelled: "cancelled", initialFailed: "failed", requestTimedOut: "timeout" },
        jobHistoryBackendService: {
          fetchHistory: async () => ({ jobs: [] }),
          cancelJob: async () => { await cancelGate; return { job: { job_id: "live", status: "cancelled", progress: 0, worker_id: "test" } }; },
        },
      });
      const opening = controller.openHistoryJob("archive");
      if (first === "history") {
        releaseHistory();
        const opened = await opening;
        writes.length = 0;
        releaseCancel();
        const cancelled = await cancelling;
        assert.equal(opened.ok, !failed);
        assert.equal(cancelled.ok, true);
        if (cancelled.ok) assert.equal(cancelled.contextChanged === true, !failed);
        assert.deepEqual(writes.filter(([key]) => key === "setJob").map(([, value]) => value.job_id), failed ? ["live"] : []);
      } else {
        releaseCancel();
        assert.equal((await cancelling).ok, true);
        writes.length = 0;
        releaseHistory();
        assert.equal((await opening).ok, false, "a pending read must not resurrect an observation changed by accepted cancellation");
        assert.deepEqual(writes, []);
      }
    });
  }
}
