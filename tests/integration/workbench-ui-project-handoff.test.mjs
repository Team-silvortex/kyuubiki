import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PROJECT_ID, installProjectWorkbenchTestHooks, runtime, usingWorkbench } from "./workbench-ui-project-fixture.shared.mjs";
import { runPanelLese } from "./workbench-panel-leselang.shared.mjs";
import { describeLeselang } from "./leselang-version.shared.mjs";
import { verifyThreeShellRecovery } from "./desktop-three-shell-recovery.shared.mjs";

installProjectWorkbenchTestHooks();
async function mountHandoffPreview(page, catalogOffline) {
  const shell = "http://tauri.localhost", editor = runtime.frontendUrl;
  await page.context().grantPermissions(["local-network-access"], { origin: shell });
  const script = await readFile(new URL("../../apps/workbench-gui/ui/project-handoff.js", import.meta.url), "utf8");
  await page.route(shell + "/handoff.js", route => route.fulfill({ contentType: "text/javascript", body: script }));
  const controls = await readFile(new URL("../../apps/workbench-gui/ui/shared/model-handoff.js", import.meta.url), "utf8");
  await page.route(shell + "/shared/model-handoff.js", route => route.fulfill({ contentType: "text/javascript", body: controls }));
  await page.route(shell + "/", route => route.fulfill({ contentType: "text/html",
    body: '<iframe title="Workbench"></iframe>' }));
  // Keep both the real editor and its local API isolated from any installed runtime.
  await page.route(editor + "/api/**", async route => {
    const url = new URL(route.request().url());
    if (catalogOffline() && url.pathname === "/api/v1/projects") return route.fulfill({ status: 503, json: { error: "offline" } });
    const response = await route.fetch({ url: runtime.backendUrl + url.pathname + url.search });
    await route.fulfill({ response });
  });
  await page.goto(shell);
  await page.locator("iframe").evaluate((el, url) => { el.src = url + "/?desktopLayout=1"; }, editor);
  const frame = await page.locator("iframe").elementHandle().then(handle => handle.contentFrame());
  const failures = [];
  page.on("requestfailed", req => failures.push([req.url(), req.failure()?.errorText]));
  await frame.waitForFunction(expected => window.__kyuubikiPwdt?.state().selectedProjectId === expected, PROJECT_ID,
    { timeout: 25_000 }).catch(async error => {
    throw new Error(`${error}: ${frame.url()} ${JSON.stringify(await frame.evaluate(() => ({
      state: window.__kyuubikiPwdt?.state(), text: document.body.innerText.slice(0, 640) })))} failures=${JSON.stringify(failures.slice(-8))}`);
  });
  await page.bringToFront();
  const handoff = (projectId, requestId = "request", modelStep) => page.evaluate(async ({ projectId, editor, requestId, modelStep }) => {
    const { installProjectHandoff } = await import("/handoff.js");
    const calls = [];
    const run = installProjectHandoff(document.querySelector("iframe"), async (cmd, args) => {
      if (cmd === "claim_project_handoff") return { id: requestId, projectId, modelStep, expires: Date.now() + 10_000 };
      if (cmd === "finish_project_handoff") calls.push(args);
      else throw Error(cmd);
    }, id => calls.push(id), editor);
    await run();
    return calls;
  }, { projectId, editor, requestId, modelStep });
  const selected = () => frame.evaluate(() => window.__kyuubikiPwdt.state().selectedProjectId);
  return { editor, frame, handoff, selected };
}

test("Hub reopens through Installer recovery without replay and confirms only Workbench's project readback", { timeout: 120_000 }, async () => {
  await usingWorkbench(async (page, library) => {
    let offline = false;
    const editor = await mountHandoffPreview(page, () => offline);
    await verifyThreeShellRecovery(page, editor, runtime, value => { offline = value; });
    assert.deepEqual(library.writes, []);
    assert.deepEqual(runtime.state.projectMutations, []);
  });
});

test("desktop handoff reads the editable project, not a same-name row or a launch receipt", { timeout: 120_000 }, async t => {
  await usingWorkbench(async (page, library) => {
    const id = "second-beam", name = "Cantilever";
    runtime.state.projects[0].name = name;
    let offline = false;
    const { editor, frame, handoff, selected } = await mountHandoffPreview(page, () => offline);
    const failure = reason => [{ id: "request", selected: null, reason }];
    // Arrives after boot: the open editor's old list has no row for this ID.
    assert.equal(await frame.evaluate(() => window.__kyuubikiPwdt.state().projectCount), 1);
    runtime.state.projects.push({ ...runtime.state.projects[0], name, project_id: id, models: [] });
    for (const target of [id, id, "unknown", name]) {
      const ok = target === id;
      assert.deepEqual(await handoff(target), ok ? [{ id: "request", selected: id }, id] : failure("project_not_found"));
      assert.equal(await selected(), id);
    }
    assert.equal(await frame.evaluate(() => window.__kyuubikiPwdt.state().projectCount), 2);
    offline = true;
    assert.deepEqual(await handoff(PROJECT_ID), failure("catalog_unavailable"));
    assert.equal(await selected(), id);
    offline = false;
    assert.deepEqual(await handoff(id), [{ id: "request", selected: id }, id]);
    if (process.env.KYUUBIKI_LESELANG_ROOT) {
      const baseline = await describeLeselang(process.env.KYUUBIKI_LESELANG_ROOT);
      t.diagnostic(`Leselang local baseline: ${JSON.stringify(baseline)}`);
      const controls = await frame.evaluateHandle(() => window.__kyuubikiProjectLeseObservation());
      try {
        const result = await runPanelLese(page, process.env.KYUUBIKI_LESELANG_ROOT, "read-active-project.lese", null, undefined, controls);
        assert.equal(result.value, id);
        assert.equal(result.clicks, 0);
      } finally { await controls.dispose(); }
    }
    assert.equal(runtime.state.projects.length, 2);
    assert.deepEqual(runtime.state.projectMutations, []);
    assert.deepEqual(library.writes, []);
    offline = true;
    await frame.goto(editor + "/?desktopLayout=1");
    await frame.waitForFunction(() => window.__kyuubikiPwdt?.state().projectCatalogReadFailed === true);
    assert.deepEqual(await handoff(id), failure("catalog_unavailable"));
    offline = false;
    runtime.state.projects.length = 0;
    await frame.goto(editor + "/?desktopLayout=1");
    await frame.waitForFunction(() => window.__kyuubikiPwdt?.state().projectCatalogLoaded === true);
    assert.deepEqual(await handoff(id), failure("project_not_found"));
    assert.equal(await selected(), null);
    assert.deepEqual(runtime.state.projectMutations, []);
  });
});
