import assert from "node:assert/strict";
import { test } from "node:test";
import { usingWorkbench, invoke, openWorkbench, holdRequest, installProjectWorkbenchTestHooks } from "./workbench-ui-project-fixture.shared.mjs";
import { installProjectionSolver } from "./workbench-ui-pwdt-projection-fixture.shared.mjs";

installProjectWorkbenchTestHooks();
const action = (page, name) => page.locator(`[data-workbench-research-action="${name}"]`);

function cantilever(load) {
  return {
    nodes: ["clamp", "mid", "tip"].map((id, i) => ({
      id, x: i / 10, fix_y: i === 0, fix_rz: i === 0, load_y: i === 2 ? -load : 0, moment_z: 0,
    })),
    elements: [0, 1].map(i => ({
      id: "span-" + i, node_i: i, node_j: i + 1, material_id: "al",
      youngs_modulus: 69e9, moment_of_inertia: 1.0666666666666667e-10,
      section_modulus: 5.3333333333333334e-8, distributed_load_y: 0,
    })),
    materials: [{ id: "al", name: "Al", youngs_modulus: 69e9, poisson_ratio: 0.33, density: 2700 }],
  };
}

async function prepareBeamPlan(page) {
  const plan = { summary: "Check the cantilever", rationale: "Test handover", suggested_actions: [
    { action: "job/run", payload: {}, reason: "Solve the current beam" },
    { action: "nav/setSidebarSection", payload: { section: "store" }, reason: "Only if still in control" },
  ] };
  await page.route("**/api/assistant/capabilities", route => route.fulfill({ json: { schema_version: "kyuubiki.model-gateway/v1" } }));
  await page.route("**/api/assistant/request", route => route.fulfill({
    json: { choices: [{ message: { content: JSON.stringify(plan) } }] },
  }));
  await openWorkbench(page);
  await invoke(page, "settings/patch", { language: "en" });
  await invoke(page, "state/replaceBeamModel", cantilever(1));
  await invoke(page, "model/saveAs", { name: "4 mm cantilever" });
  const preview = page.locator('[data-workbench-research="preview"]');
  await preview.locator("summary").click();
  await preview.getByText(/Load Y -1 N/).waitFor();
  await page.locator(".assistant-float-launcher").click();
  const panel = page.locator(".assistant-float-panel");
  await panel.getByRole("button", { name: "Model API connection", exact: true }).click();
  await panel.getByLabel("API base URL", { exact: true }).fill("http://localhost:1234/v1");
  await panel.getByLabel("Model ID", { exact: true }).fill("beam-test");
  await panel.getByLabel("Request", { exact: true }).fill("Run the beam, then open the store");
  await panel.getByRole("button", { name: "Generate plan", exact: true }).click();
  await panel.getByRole("checkbox", { name: /I reviewed this plan/ }).check();
  return preview;
}

for (const { description, stopFirst, retryBeforeReceipt } of [
  { description: "receive 1 N before retry", stopFirst: true, retryBeforeReceipt: false },
  { description: "receive 1 N after retry", stopFirst: true, retryBeforeReceipt: true },
  { description: "edit directly without Stop", stopFirst: false, retryBeforeReceipt: true },
]) {
  test("assistant handoff preserves a 2 N edit: " + description, { timeout: 90_000 }, async () => {
    await usingWorkbench(async (page, library) => {
      const solver = await installProjectionSolver(page);
      const preview = await prepareBeamPlan(page);
      let release;
      const gate = new Promise(resolve => { release = resolve; });
      solver.beforeJobResponse = async job => {
        if (job.job_id !== "projection-job-1") return;
        await page.route("**/api/v1/jobs/projection-job-1", async route => {
          await gate;
          await route.fallback();
        });
      };
      const stop = page.locator(".assistant-model-stop");
      const retry = async () => {
        const result = await invoke(page, "job/run");
        assert.equal(result.jobId, "projection-job-2");
      };
      try {
        const poll = page.waitForRequest("**/api/v1/jobs/projection-job-1");
        await page.getByRole("button", { name: "Execute plan", exact: true }).click();
        await poll;
        if (stopFirst) {
          page.once("dialog", dialog => dialog.accept());
          await stop.click();
        }
        if (retryBeforeReceipt) {
          await invoke(page, "selection/set", { nodeIndex: 2, elementIndex: null });
          const load = page.locator('[data-model-field="load_y"]');
          assert.equal(await load.inputValue({ timeout: 5000 }), "-1");
          await load.selectText();
          await load.pressSequentially("-");
          assert.match(await preview.innerText(), /Load Y -1 N/);
          await load.pressSequentially("2");
          await load.press("Tab");
          assert.equal(await load.inputValue(), "-2");
          await preview.getByText(/Load Y -2 N/).waitFor();
        } else {
          await invoke(page, "state/replaceBeamModel", cantilever(2));
        }
        const saved = await invoke(page, "model/save");
        assert.ok(saved.versionId);
        assert.equal(library.versions.find(v => v.version_id === saved.versionId).payload.nodes.at(-1).load_y, -2);
        if (retryBeforeReceipt) await retry();
        release();
        await stop.waitFor({ state: "detached" });
        assert.match(await preview.innerText(), /Load Y -2 N/);
        if (!retryBeforeReceipt) await retry();
        assert.deepEqual(solver.submissions.map(({ input }) => input.nodes.at(-1).load_y), [-1, -2]);
        assert.equal(solver.submissions[1].input.model_version_id, saved.versionId);
        assert.match(await page.locator('[data-workbench-research="receipt"]').innerText(), /projection-job-2/);
        const state = await page.evaluate(() => window.__kyuubikiPwdt.state());
        assert.equal(state.sidebarSection, "model");
        assert.equal(state.selectedVersionId, saved.versionId);
        assert.equal(state.hasResult, true);
      } finally {
        release();
      }
    });
  });
}

test("the load field edits the selected thermal beam without changing its thermal section", { timeout: 90_000 }, async () => {
  await usingWorkbench(async (page, library) => {
    await openWorkbench(page);
    await invoke(page, "nav/setStudyKind", { studyKind: "thermal_beam_1d" });
    await invoke(page, "model/saveAs", { name: "Thermal beam" });
    const before = structuredClone(library.versions.at(-1).payload);
    await invoke(page, "selection/set", { nodeIndex: before.nodes.length - 1, elementIndex: null });
    const field = page.locator('[data-model-field="load_y"]');
    await field.fill("-2.5");
    await field.press("Tab");
    const saved = await invoke(page, "model/save");
    const after = library.versions.find(v => v.version_id === saved.versionId).payload;
    assert.equal(after.kind, "thermal_beam_1d");
    assert.deepEqual(after.elements, before.elements);
    before.nodes.at(-1).load_y = -2.5;
    assert.deepEqual(after.nodes, before.nodes);
  });
});

test("research toolbar completes setup, inline checkpoint, run and result without leaving the model", { timeout: 90_000 }, async () => {
  await usingWorkbench(async (page, library) => {
    const solver = await installProjectionSolver(page);
    await openWorkbench(page);
    await invoke(page, "nav/setStudyKind", { studyKind: "heat_bar_1d" });
    await page.evaluate(() => window.__kyuubikiPwdt.openSidebar("model"));
    assert.equal(await action(page, "result").isDisabled(), true);
    await page.locator('[data-workbench-toggle-dock="sidebar"]').click();
    await page.locator('[data-workbench-toggle-dock="inspector"]').click();
    await action(page, "study").click();
    await page.locator('[data-workbench-model-study="panel"]').waitFor();
    await page.locator('[data-workbench-toggle-dock="sidebar"]').click();
    await action(page, "model").click();
    assert.equal(await page.locator(".workspace-sidebar").isVisible(), true);
    assert.equal(await action(page, "model").getAttribute("aria-pressed"), "true");
    await action(page, "save").click();
    const save = page.locator('[data-workbench-research="save"]');
    await save.locator('[data-workbench-immersive-save="name"]').fill("Nearby research checkpoint");
    await save.locator('[data-workbench-immersive-save="save"]').click();
    await page.waitForFunction(() => Boolean(window.__kyuubikiPwdt.state().selectedVersionId));
    assert.equal(library.models.length, 1);
    assert.equal(library.versions.length, 1);
    const version = library.versions[0].version_id;
    await page.waitForFunction(() => !document.querySelector('[data-workbench-research="save"] input')?.disabled);
    await save.locator("input").press("Escape");
    await save.waitFor({ state: "detached" });
    assert.equal(await save.count(), 0);
    assert.equal(await action(page, "save").evaluate((button) => button === document.activeElement), true);
    await action(page, "run").click();
    await page.evaluate(() => window.__kyuubikiPwdt.waitForState({ hasResult: true, jobStatus: "completed" }));
    assert.equal(solver.submissions.length, 1);
    assert.equal(solver.submissions[0].input.model_version_id, version);
    assert.equal(await page.locator(".workspace-inspector").isVisible(), false);
    await action(page, "result").click();
    await page.locator('[data-workbench-panel="inspector"][data-workbench-inspector-tab="result"]').waitFor();
    assert.equal(await page.evaluate(() => window.__kyuubikiPwdt.state().sidebarSection), "model");
    await page.locator('[data-workbench-inspector-tab-target="status"]').click();
    await action(page, "result").click();
    await page.locator('[data-workbench-inspector-tab="result"]').waitFor();
  });
});

test("the small beam preview matches the signed load in the outgoing solve request", { timeout: 90_000 }, async () => {
  await usingWorkbench(async (page) => {
    await openWorkbench(page);
    await invoke(page, "nav/setStudyKind", { studyKind: "beam_1d" });
    await page.evaluate(() => window.__kyuubikiPwdt.openSidebar("model"));
    const preview = page.locator('[data-workbench-research="preview"]');
    await preview.locator("summary").focus();
    await page.keyboard.press("Enter");
    await preview.getByText(/-12000 N/).waitFor();
    const text = await preview.innerText();
    if (process.env.KYUUBIKI_RUN_REVIEW_SCREENSHOT) {
      await page.locator('[data-workbench-research="toolbar"]').screenshot({ path: process.env.KYUUBIKI_RUN_REVIEW_SCREENSHOT });
    }
    let payload;
    await page.route("**/api/v1/fem/beam-1d/jobs", async route => {
      payload = route.request().postDataJSON();
      await route.fulfill({ status: 422, json: { error: "test stops at admission" } });
    });
    await action(page, "run").click();
    await page.locator('[data-workbench-research="toolbar"] [role="alert"]').waitFor();
    const loaded = payload.nodes.filter(node => node.load_y !== 0);
    assert.equal(loaded.length, 1);
    assert.ok(text.includes(loaded[0].id));
    assert.ok(text.includes(loaded[0].load_y + " N"));
    assert.ok(text.includes(loaded[0].moment_z + " N·m"));
    assert.equal(await action(page, "result").isEnabled(), false);
  });
});

test("research toolbar rejects duplicate submissions and recovers after a failed call", { timeout: 90_000 }, async () => {
  await usingWorkbench(async (page) => {
    const solver = await installProjectionSolver(page);
    await openWorkbench(page);
    await invoke(page, "nav/setStudyKind", { studyKind: "heat_bar_1d" });
    await page.evaluate(() => window.__kyuubikiPwdt.openSidebar("model"));
    let attempts = 0;
    const held = await holdRequest(page, "/api/v1/fem/heat-bar-1d/jobs", "POST", (route) => {
      attempts += 1;
      return route.fulfill({ status: 503, json: { error: "research service temporarily unavailable" } });
    });
    try {
      await action(page, "run").evaluate((button) => { button.click(); button.click(); });
      await held.received;
      assert.equal(await action(page, "run").isDisabled(), true);
      held.release();
      await page.locator('[data-workbench-research="toolbar"] [role="alert"]').waitFor();
      assert.equal(attempts, 1);
      assert.equal(await action(page, "run").isEnabled(), true);
      assert.equal(solver.submissions.length, 0);
    } finally { held.release(); }
    await page.unroute("**/api/v1/fem/heat-bar-1d/jobs");
    await action(page, "run").click();
    await page.evaluate(() => window.__kyuubikiPwdt.waitForState({ hasResult: true }));
    assert.equal(solver.submissions.length, 1);
    assert.equal(await page.locator('[data-workbench-research="toolbar"] [role="alert"]').count(), 0);
  });
});

test("submission, admission, worker execution and usable results are distinct", {timeout: 90_000}, async () => {
  await usingWorkbench(async page => {
    const solver = await installProjectionSolver(page);
    await openWorkbench(page);
    await invoke(page, "nav/setStudyKind", {studyKind:"heat_bar_1d"});
    await page.evaluate(() => window.__kyuubikiPwdt.openSidebar("model"));
    await action(page,"run").click();
    await page.evaluate(() => window.__kyuubikiPwdt.waitForState({jobStatus:"completed", hasResult:true}));
    let allowPost, allowSolving, allowFinish, entered;
    const post = new Promise(r => {allowPost=r;});
    const solving = new Promise(r => {allowSolving=r;});
    const finish = new Promise(r => {allowFinish=r;});
    const submitted = new Promise(r => {entered=r;});
    solver.beforeJobResponse = async job => {
      job.status="queued"; job.worker_id=null;
      let polls=0;
      await page.route("**/api/v1/jobs/"+job.job_id, async route => {
        const done=++polls>1;
        await (done?finish:solving);
        await route.fulfill({json:{job:{...job,status:done?"completed":"solving",worker_id:"lab-worker",
          has_result:done,progress:done?1:0.5},result:solver.results.at(-1)}});
      });
      entered();
      await post;
    };
    const receipt = phase => page.locator(`[data-workbench-research="receipt"][data-phase="${phase}"]`);
    try {
      await action(page,"run").click();
      await submitted;
      await receipt("submitting").waitFor();
      assert.doesNotMatch(await receipt("submitting").innerText(), /projection-job-1/);
      await assert.rejects(invoke(page,"job/run"), /WORKBENCH_RUN_IN_FLIGHT/);
      assert.equal(solver.submissions.length,2,"GUI and automation share one admission lock");
      allowPost();
      await receipt("queued").waitFor();
      assert.match(await receipt("queued").innerText(),/projection-job-2/);
      assert.doesNotMatch(await receipt("queued").innerText(),/lab-worker/);
      allowSolving();
      await receipt("solving").waitFor();
      assert.match(await receipt("solving").innerText(),/lab-worker/);
      assert.equal(await page.evaluate(()=>window.__kyuubikiPwdt.state().hasResult),false);
      assert.equal(await action(page,"result").isDisabled(),true);
      allowFinish();
      await receipt("completed").waitFor();
      await action(page,"result").click();
      await page.locator('[data-workbench-inspector-tab="result"]').waitFor();
    } finally {allowPost();allowSolving();allowFinish();}
  });
});

test("research submission stays locked after leaving and reopening the model panel", { timeout: 90_000 }, async () => {
  await usingWorkbench(async (page) => {
    const solver = await installProjectionSolver(page);
    await openWorkbench(page);
    await invoke(page, "nav/setStudyKind", { studyKind: "heat_bar_1d" });
    await page.evaluate(() => window.__kyuubikiPwdt.openSidebar("model"));
    const held = await holdRequest(page, "/api/v1/fem/heat-bar-1d/jobs", "POST");
    try {
      await action(page, "run").click();
      await held.received;
      await invoke(page, "nav/setSidebarSection", { section: "system" });
      await invoke(page, "nav/setSidebarSection", { section: "model" });
      assert.equal(await action(page, "run").isDisabled(), true);
      held.release();
      await page.evaluate(() => window.__kyuubikiPwdt.waitForState({ hasResult: true }));
      assert.equal(solver.submissions.length, 1);
    } finally { held.release(); }
  });
});

test("research toolbar can cancel a running observation without duplicate requests or stale errors", { timeout: 90_000 }, async () => {
  await usingWorkbench(async (page) => {
    const solver = await installProjectionSolver(page);
    let cancellations = 0;
    let releaseCancel;
    const cancelGate = new Promise((resolve) => { releaseCancel = resolve; });
    solver.beforeJobResponse = async (job) => {
      await page.route(`**/api/v1/jobs/${job.job_id}`, (route) => route.fulfill({ json: { job } }));
      await page.route(`**/api/v1/jobs/${job.job_id}/cancel`, async (route) => {
        cancellations += 1;
        await cancelGate;
        job.status = "cancelled";
        await route.fulfill({ json: { job } });
      });
    };
    await openWorkbench(page);
    await invoke(page, "nav/setStudyKind", { studyKind: "heat_bar_1d" });
    await page.evaluate(() => window.__kyuubikiPwdt.openSidebar("model"));
    try {
      await action(page, "run").click();
      await action(page, "cancel").waitFor();
      assert.equal(await action(page, "run").isDisabled(), true);
      assert.equal(await action(page, "cancel").isEnabled(), true);
      page.once("dialog", (dialog) => dialog.accept());
      await action(page, "cancel").evaluate((button) => { button.click(); button.click(); });
      await page.waitForFunction(() => document.querySelector('[data-workbench-research-action="cancel"]')?.disabled);
      releaseCancel();
      await page.evaluate(() => window.__kyuubikiPwdt.waitForState({ jobStatus: "cancelled" }));
      await page.waitForFunction(() => !document.querySelector('[data-workbench-research-action="run"]')?.disabled);
      assert.equal(cancellations, 1);
      assert.equal(solver.submissions.length, 1);
      assert.equal(await action(page, "result").isDisabled(), true);
      assert.equal(await page.locator('[data-workbench-research="toolbar"] [role="alert"]').count(), 0);
    } finally { releaseCancel(); }
  });
});

test("research actions fit compact, RTL and desktop layouts without displacing the viewport", { timeout: 90_000 }, async () => {
  await usingWorkbench(async (page, library) => {
    await openWorkbench(page);
    await page.evaluate(() => window.__kyuubikiPwdt.openSidebar("model"));
    for (const [language, width, height] of [["zh", 1440, 900], ["de", 1024, 768], ["ar", 768, 720], ["es", 390, 844]]) {
      await page.setViewportSize({ width, height });
      await invoke(page, "settings/patch", { language });
      const toolbar = page.locator('[data-workbench-research="toolbar"]');
      await toolbar.waitFor();
      const fits = await toolbar.evaluate((root) => {
        const bounds = root.getBoundingClientRect();
        return [...root.querySelectorAll("button")].every((button) => {
          const rect = button.getBoundingClientRect();
          return rect.width > 0 && rect.left >= bounds.left - 1 && rect.right <= bounds.right + 1;
        }) && root.scrollWidth <= root.clientWidth + 1;
      });
      assert.equal(fits, true, `${language} controls fit at ${width}`);
      const stage = await page.locator('[data-workbench-viewport="stage"]').boundingBox();
      assert.ok(stage.height >= 200, `${language} main visualization retains height: ${stage.height}`);
      await action(page, "save").click();
      await page.locator('[data-workbench-research="save"]').waitFor();
      assert.equal(await toolbar.evaluate((root) => root.scrollWidth <= root.clientWidth + 1), true);
      await action(page, "save").click();
    }
    assert.deepEqual(library.writes, []);
  });
});
