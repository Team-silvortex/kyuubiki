import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PROJECT_ID, holdRequest, openProjectManager, installProjectWorkbenchTestHooks, runtime, usingWorkbench } from "./workbench-ui-project-fixture.shared.mjs";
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

test("editor command palette reveals the selected tool and preserves the open project", { timeout: 100_000 }, async () => {
  await usingWorkbench(async (page, library) => {
    const { frame, selected } = await mountHandoffPreview(page, () => false);
    await page.setViewportSize({ width: 1340, height: 880 });
    await page.locator("iframe").evaluate(el => { el.width = "1280"; el.height = "820"; });
    const trigger = frame.locator("[data-command-trigger]");
    const palette = frame.locator("#command-palette");
    const input = palette.getByRole("combobox");
    const go = async (query, expected) => {
      await trigger.press("Control+Shift+p");
      await input.fill(query, { timeout: 4000 });
      await input.press("Enter");
      await palette.waitFor({ state: "hidden", timeout: 4000 });
      await frame.waitForFunction(fields => {
        const state = window.__kyuubikiPwdt.state();
        return Object.entries(fields).every(([field, value]) => state[field] === value) &&
          document.querySelector(".workbench-shell").dataset.toolsHidden === "false";
      }, expected, { timeout: 5000 });
      assert.equal(await selected(), PROJECT_ID);
    };
    await go("model materials", { sidebarSection: "model", modelTab: "tools", modelToolsPage: "materials" });
    await frame.locator('[data-workbench-toggle-dock="sidebar"]').click({ timeout: 4000 });
    await frame.locator('.workbench-shell[data-tools-hidden="true"]').waitFor({ timeout: 4000 });
    await go("model materials", { sidebarSection: "model", modelToolsPage: "materials" });
    for (const modelToolsPage of ["overview", "studio", "study", "generate"]) {
      await go("model " + modelToolsPage, { sidebarSection: "model", modelTab: "tools", modelToolsPage });
    }
    await go("model tree", { sidebarSection: "model", modelTab: "tree" });
    for (const workflowPanelTab of ["overview", "catalog", "builder", "runs"]) {
      await go("workflow " + workflowPanelTab, { sidebarSection: "workflow", workflowPanelTab });
    }
    await go("store", { sidebarSection: "store" });
    for (const libraryTab of ["results", "samples", "projects", "models", "jobs"]) {
      await go("library " + libraryTab, { sidebarSection: "library", libraryTab });
    }
    for (const systemPanelTab of ["overview", "config", "runtime", "data"]) {
      await go("system " + systemPanelTab, { sidebarSection: "system", systemPanelTab });
    }
    await go("pwdt", { sidebarSection: "system", systemPanelTab: "scripts" });
    assert.deepEqual(library.writes, []);
    assert.deepEqual(runtime.state.projectMutations, []);
  });
});

test("editor preferences round-trip through the desktop dialog without reloading or writing the project", { timeout: 100_000 }, async () => {
  await usingWorkbench(async (page, library) => {
    const { editor, frame, selected } = await mountHandoffPreview(page, () => false);
    for (const file of ["editor-preferences.js", "desktop-preferences.js", "platform.js", "editor-chrome.css",
      "desktop-shell.css", "desktop-shell-runtime-mesh.css", "peer-choices.css"]) {
      const body = await readFile(new URL("../../apps/workbench-gui/ui/shared/" + file, import.meta.url), "utf8");
      await page.route("http://tauri.localhost/" + file, route => route.fulfill({
        contentType: file.endsWith(".js") ? "text/javascript" : "text/css", body,
      }));
    }
    await page.addStyleTag({ url: "http://tauri.localhost/desktop-shell.css" });
    await page.addStyleTag({ url: "http://tauri.localhost/editor-chrome.css" });
    await page.evaluate(async origin => {
      document.body.insertAdjacentHTML("beforeend",
        '<label data-desktop-language-field="Workbench">Language<select><option>English</option></select></label>');
      const { desktopSettings } = await import("/desktop-preferences.js");
      const { mountEditorPreferences } = await import("/editor-preferences.js");
      desktopSettings.bindFields((fields, show) => mountEditorPreferences(document.querySelector("iframe"), fields, show, origin));
    }, editor);
    let loads = 0;
    page.on("framenavigated", item => { if (item === frame) loads++; });
    const opener = frame.locator("button:visible:enabled").first();
    await opener.press("Control+,");
    await page.locator("dialog[open]").waitFor({ timeout: 3000 });
    const theme = page.locator("#editor-theme");
    const hints = page.locator("#editor-shortcut-hints");
    await theme.waitFor({ timeout: 5000 });
    if (process.env.KYUUBIKI_EDITOR_SETTINGS_SCREENSHOT)
      await page.locator("#desktop-settings").screenshot({ path: process.env.KYUUBIKI_EDITOR_SETTINGS_SCREENSHOT });
    const first = await theme.inputValue();
    const next = first === "marine" ? "graphite" : "marine";
    const checked = await hints.isChecked();
    await theme.selectOption(next);
    await hints.setChecked(!checked);
    await frame.waitForFunction(({ next, checked }) => {
      const saved = JSON.parse(localStorage.getItem("kyuubiki-workbench-settings") ?? "{}");
      return document.documentElement.dataset.theme === next && saved.theme === next && saved.showShortcutHints === !checked;
    }, { next, checked }, { timeout: 5000 });
    await page.keyboard.press("Escape");
    await page.locator("dialog").waitFor({ state: "hidden" });
    await opener.press("Meta+,");
    await page.locator("dialog[open]").waitFor({ timeout: 3000 });
    await theme.waitFor({ timeout: 5000 });
    assert.equal(await theme.inputValue(), next);
    assert.equal(await hints.isChecked(), !checked);
    await page.evaluate(() => document.querySelector("iframe").contentWindow.postMessage({
      type: "kyuubiki:set-language", language: "zh",
    }, document.querySelector("iframe").src));
    const translated = page.getByRole("combobox", { name: "主题", exact: true });
    await translated.waitFor({ timeout: 5000 }).catch(async error => {
      throw new Error(String(error) + "\n" + await page.locator("#desktop-settings").ariaSnapshot());
    });
    assert.equal(await translated.inputValue(), next);
    assert.equal(await page.getByRole("checkbox", { name: "快捷键提示", exact: true }).isChecked(), !checked);
    assert.equal(await selected(), PROJECT_ID);
    assert.equal(loads, 0);
    assert.deepEqual(library.writes, []);
    assert.deepEqual(runtime.state.projectMutations, []);
  });
});

test("Hub reopens through Installer recovery without replay and confirms only Workbench's project readback", { timeout: 120_000 }, async () => {
  await usingWorkbench(async (page, library) => {
    let offline = false;
    const editor = await mountHandoffPreview(page, () => offline);
    await verifyThreeShellRecovery(page, editor, runtime, value => { offline = value; });
    assert.deepEqual(library.writes, []);
    assert.deepEqual(runtime.state.projectMutations, []);
  });
});

test("a manual project handoff cannot replace edits made while the catalog was loading", { timeout: 100_000 }, async () => {
  await usingWorkbench(async (page, library) => {
    const other = "review-target";
    runtime.state.projects.push({ ...runtime.state.projects[0], name: "Another project", project_id: other, models: [] });
    const { frame, handoff, selected } = await mountHandoffPreview(page, () => false);
    await openProjectManager(frame);
    const name = frame.locator('[data-workbench-library-project-field="name"]');
    const description = frame.locator('[data-workbench-library-project-field="description"]');
    const held = await holdRequest(page, "/api/v1/projects");
    const selection = handoff(other);
    try {
      await held.received;
      await name.fill("Local title");
      await description.fill("Unsaved notes");
    } finally {
      held.release();
    }
    const refused = [{ id: "request", selected: null }];
    assert.deepEqual(await selection, refused);
    assert.deepEqual(await handoff(other), refused);
    assert.deepEqual(await handoff(PROJECT_ID), [{ id: "request", selected: PROJECT_ID }, PROJECT_ID]);
    assert.equal(await selected(), PROJECT_ID);
    assert.equal(await name.inputValue(), "Local title");
    assert.equal(await description.inputValue(), "Unsaved notes");
    assert.deepEqual(runtime.state.projectMutations, []);
    assert.deepEqual(library.writes, []);
  });
});

test("a warm editor rechecks results for the handed-off project instead of opening another project's newest job", { timeout: 100_000 }, async () => {
  await usingWorkbench(async page => {
    const other = "review-in-another-window";
    const job = (job_id, project_id) => ({ job_id, project_id, status: "completed", progress: 1,
      has_result: true, model_version_id: job_id + "-version" });
    const existing = job("earlier-window-job", PROJECT_ID);
    runtime.state.adminJobs.push(existing);
    const { frame, handoff, selected } = await mountHandoffPreview(page, () => false);
    await page.locator("iframe").evaluate(el => { el.width = "1280"; el.height = "820"; });
    await frame.waitForFunction(() => window.__kyuubikiGui.state().jobHistoryCount === 1, null, { timeout: 8000 });
    const latest = job("new-result-in-another-window", other);
    runtime.state.projects.push({ ...runtime.state.projects[0], project_id: other, models: [] });
    runtime.state.adminJobs.push(latest);
    assert.deepEqual(await handoff(other), [{ id: "request", selected: other }, other]);
    await frame.locator('[aria-label="workbench-rail:library"]').click();
    await frame.locator('[data-workbench-library-tab="results"]').click();
    const results = frame.locator("[data-workbench-history-job-id]");
    await results.first().waitFor({ timeout: 8000 });
    await frame.waitForFunction(() => window.__kyuubikiGui.state().jobHistoryCount === 2, null, { timeout: 5000 });
    assert.deepEqual(await results.locator("strong").allTextContents(), [existing.job_id, latest.job_id]);
    const newer = job("new-result-for-same-project", other);
    runtime.state.adminJobs.splice(1, 0, newer);
    assert.deepEqual(await handoff(other, "again"), [{ id: "again", selected: other }, other]);
    await frame.waitForFunction(() => window.__kyuubikiGui.state().jobHistoryCount === 3, null, { timeout: 5000 });
    assert.deepEqual(await results.locator("strong").allTextContents(), [existing.job_id, newer.job_id, latest.job_id]);
    const card = frame.locator('[data-workbench-sidebar-section="library"] .sidebar-card--compact')
      .filter({ hasText: other });
    const [read] = await Promise.all([
      page.waitForRequest(req => /^\/api\/v1\/jobs\/[^/]+$/.test(new URL(req.url()).pathname), { timeout: 5000 }),
      card.locator("button").click({ timeout: 5000 }),
    ]);
    assert.equal(new URL(read.url()).pathname, "/api/v1/jobs/" + newer.job_id);
    assert.equal(await selected(), other);
    assert.deepEqual(runtime.state.projectMutations, []);
  });
});

test("history retries read jobs only, without treating a stale row as latest or resetting a pending draft", { timeout: 100_000 }, async () => {
  await usingWorkbench(async page => {
    const row = { job_id: "cache-only", project_id: PROJECT_ID, status: "completed", progress: 1, has_result: true };
    runtime.state.adminJobs.push(row);
    const { frame } = await mountHandoffPreview(page, () => false);
    await page.locator("iframe").evaluate(el => { el.width = "1280"; el.height = "820"; });
    await frame.waitForFunction(() => window.__kyuubikiGui.state().jobHistoryCount === 1, null, { timeout: 8000 });
    await openProjectManager(frame);
    const notes = frame.locator('[data-workbench-library-project-field="description"]');
    await notes.fill("Still deciding");
    const reads = [];
    page.on("request", req => {
      const path = new URL(req.url()).pathname;
      if (path === "/api/v1/projects" || path.startsWith("/api/v1/jobs")) reads.push(path);
    });
    let failed = false;
    const pending = await holdRequest(page, "/api/v1/jobs", "GET", route => {
      if (failed) return route.fallback();
      failed = true;
      return route.fulfill({ status: 503, json: { error: "history unavailable" } });
    });
    const card = frame.locator('[data-workbench-sidebar-section="library"] .sidebar-card--compact')
      .filter({ hasText: PROJECT_ID });
    const action = card.locator("button");
    try {
      await frame.locator('[data-workbench-library-tab="jobs"]').click();
      await pending.received;
      await card.locator("button:disabled").waitFor({ timeout: 4000 });
      assert.ok(await frame.locator('[data-workbench-history-job-id="cache-only"]').isVisible());
    } finally { pending.release(); }
    await card.locator("button:enabled").waitFor({ timeout: 5000 });
    const retryLabel = await action.innerText();
    runtime.state.adminJobs.unshift({ ...row, job_id: "fresh-result" });
    await action.click();
    await frame.locator('[data-workbench-history-job-id="fresh-result"]').waitFor({ timeout: 5000 });
    await card.locator("button:enabled").waitFor({ timeout: 5000 });
    assert.notEqual(await action.innerText(), retryLabel);
    assert.deepEqual(reads, ["/api/v1/jobs", "/api/v1/jobs"]);
    await openProjectManager(frame);
    assert.equal(await notes.inputValue(), "Still deciding");
    assert.deepEqual(runtime.state.projectMutations, []);
  });
});

test("manual project picker keeps an unsaved description on cancel and discards it only on confirmation", { timeout: 100_000 }, async () => {
  await usingWorkbench(async (page, library) => {
    runtime.state.projects.push({ ...runtime.state.projects[0], project_id: "review-target",
      name: "Another project", description: "Saved review notes", models: [] });
    const [original, other] = structuredClone(runtime.state.projects);
    const { frame, selected } = await mountHandoffPreview(page, () => false);
    await page.locator("iframe").evaluate(el => { el.width = "1280"; el.height = "820"; });
    await openProjectManager(frame);
    const picker = frame.locator('[data-workbench-library-project-field="selection"]');
    const name = frame.locator('[data-workbench-library-project-field="name"]');
    const description = frame.locator('[data-workbench-library-project-field="description"]');
    const dialog = frame.locator("dialog[data-project-discard][open]");
    const checkEditor = async (project, notes = project.description) => {
      await frame.waitForFunction(id => window.__kyuubikiPwdt.state().selectedProjectId === id,
        project.project_id, { timeout: 5000 });
      assert.equal(await picker.inputValue(), project.project_id);
      assert.equal(await name.inputValue(), project.name);
      assert.equal(await description.inputValue(), notes);
      assert.equal(await dialog.isVisible(), false);
    };

    await checkEditor(original);
    const draft = "Unsaved notes for the original project";
    await description.fill(draft);
    await picker.selectOption(other.project_id);
    await dialog.waitFor({ timeout: 5000 });
    assert.equal(await selected(), original.project_id);
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await checkEditor(original, draft);

    await picker.selectOption(other.project_id);
    await dialog.waitFor({ timeout: 5000 });
    assert.equal(await selected(), original.project_id);
    await dialog.getByRole("button", { name: "Discard", exact: true }).click();
    await checkEditor(other);
    await picker.selectOption(original.project_id);
    await checkEditor(original);
    // A new project's drafts do not have a saved row to compare with.
    await picker.selectOption("");
    await frame.waitForFunction(() => window.__kyuubikiPwdt.state().selectedProjectId === null, null, { timeout: 5000 });
    await name.fill("Not saved yet");
    await description.fill("Notes before creation");
    await picker.selectOption(other.project_id);
    await dialog.waitFor({ timeout: 5000 });
    await dialog.getByRole("button", { name: "Cancel", exact: true }).press("Escape");
    await dialog.waitFor({ state: "hidden", timeout: 5000 });
    assert.equal(await selected(), null);
    assert.equal(await picker.inputValue(), "");
    assert.equal(await name.inputValue(), "Not saved yet");
    assert.equal(await description.inputValue(), "Notes before creation");
    await picker.selectOption(other.project_id);
    await dialog.getByRole("button", { name: "Discard", exact: true }).click({ timeout: 5000 });
    await checkEditor(other);
    assert.deepEqual(runtime.state.projectMutations, []);
    assert.deepEqual(runtime.state.projects, [original, other]);
    assert.deepEqual(library.writes, []);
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
