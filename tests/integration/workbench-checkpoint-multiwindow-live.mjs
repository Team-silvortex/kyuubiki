// Opt-in, disposable project and real HTTP/SQLite. No installed application,
// provider, solver request or mocked project response. Only delivery is held.
import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { withStudyServices } from "./hub-research-live.shared.mjs";
import { launchStudyBrowser } from "./hub-research.shared.mjs";
import { guardedAppendPath, invoke, openSavedModels, waitForGuiTransition } from "./workbench-ui-project-fixture.shared.mjs";
import { freshBar } from "./workbench-takeover-readback.shared.mjs";

const name = "Workbench draft - unconfirmed copy";
const pending = async page => (await invoke(page, "model/listPendingSaves")).pending;
const selection = page => page.evaluate(() => window.__kyuubikiGui.state().selectedVersionId);
const versionRoute = id => "/api/v1/model-versions/" + id;
const settle = p => p.then(value => ({ value }), error => ({ error: error.message }));

async function holdCommitted(page, pathname, method) {
  const ready = Promise.withResolvers();
  const release = Promise.withResolvers();
  const done = Promise.withResolvers();
  const handler = async route => {
    if (route.request().method() !== method) return route.fallback();
    try {
      const response = await route.fetch({ maxRedirects: 0, maxRetries: 0, timeout: 12_000 });
      assert.ok(response.ok(), method + " failed: " + response.status());
      ready.resolve(await response.json());
      await release.promise;
      await route.fulfill({ response });
      done.resolve();
    } catch (error) {
      ready.reject(error);
      done.reject(error);
    }
  };
  void done.promise.catch(() => {});
  const match = url => url.pathname === pathname;
  await page.route(match, handler);
  return {
    async wait(action) {
      let timer;
      try {
        return await Promise.race([
          ready.promise,
          ...(action ? [action.then(({ error }) => assert.fail(error ?? "action settled before delivery"))] : []),
          new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error(method + " never reached " + pathname)), 16_000);
          }),
        ]);
      } finally { clearTimeout(timer); }
    },
    async deliver() {
      release.resolve();
      await done.promise;
      await page.unroute(match, handler);
    },
    abort: () => release.resolve(),
  };
}

async function openSpan(page) {
  await page.evaluate(() => {
    window.__kyuubikiPwdt.openSidebar("model");
    window.__kyuubikiPwdt.openTabs({ modelTab: "tools", modelToolsPage: "study" });
  });
  const length = page.getByRole("spinbutton", { name: "Span (m)", exact: true });
  await length.waitFor();
  assert.equal(await length.inputValue(), "1.2");
  return length;
}

async function appendControl({ open, hold, request, paths, dir }) {
  const { project: { project_id: id } } = await request("projects", { name: "Version during edit" });
  const page = await open(id);
  const before = paths.length;
  const created = await invoke(page, "model/saveAs", { name: "Original bar" });
  const base = await selection(page);
  const route = guardedAppendPath(created.modelId, base);
  const gate = await hold(page, route, "POST");
  const saving = settle(invoke(page, "model/save", { name: "Version in flight", expected_version_id: base }));
  const { version } = await gate.wait(saving);
  const span = await openSpan(page);
  await span.fill("1.7");
  await span.blur();
  assert.equal(await span.inputValue(), "1.7");
  await gate.deliver();
  const { value, error } = await saving;
  assert.equal(error, undefined);
  assert.equal(value.versionId, version.version_id);
  assert.equal(value.contextChanged, true);
  assert.equal(await selection(page), base, "the commit is not a binding for the new geometry");
  assert.equal(await span.inputValue(), "1.7");
  assert.equal(await page.evaluate(() => window.__kyuubikiGui.state().loadedModelName), "Original bar");
  assert.deepEqual(await pending(page), []);
  await page.screenshot({ path: dir + "/append-held.png" });

  // Only an explicit new Save As may create another model. Never rebase a
  // changed input onto the delayed version or issue a transparent retry.
  const create = "/api/v1/projects/" + id + "/models";
  const expected = [["POST", create], ["POST", route]];
  assert.deepEqual(paths.slice(before), expected);
  await openSavedModels(page);
  await page.getByRole("textbox", { name: "Model", exact: true }).fill("Human bar");
  const done = page.waitForResponse(r => r.request().method() === "POST" && new URL(r.url()).pathname === create);
  await page.getByRole("button", { name: "Save As", exact: true }).click();
  const response = await done;
  assert.equal(response.status(), 201);
  const { model } = await response.json();
  const copy = model.latest_version_id;
  await page.evaluate(id => window.__kyuubikiPwdt.waitForState({ selectedVersionId: id }), copy);
  const saved = await request("projects/" + id + "/bundle");
  assert.equal(saved.models.length, 2);
  assert.notEqual(model.model_id, created.modelId);
  assert.equal(saved.model_versions.length, 3);
  const ids = [base, version.version_id, copy];
  assert.equal(new Set(ids).size, 3);
  const records = ids.map(key => saved.model_versions.find(entry => entry.version_id === key));
  assert.deepEqual(records.map(row => row.model_id), [created.modelId, created.modelId, model.model_id]);
  assert.deepEqual(records.map(row => row.payload.length), [1.2, 1.2, 1.7]);
  assert.deepEqual(records.map(row => row.payload.name), ["Original bar", "Version in flight", "Human bar"]);
  assert.deepEqual(paths.slice(before), [...expected, ["POST", create]]);
  assert.deepEqual(await pending(page), []);
  await page.close();
  return { project: id, versions: ids, savedM: records.map(row => row.payload.length), selected: copy, writes: 3 };
}

async function toolbarControls({ open, hold, request, paths, dir }) {
  const rows = [];
  for (const edit of ["navigate", "length", "revert"]) {
    const { project: { project_id: id } } = await request("projects", { name: "Toolbar " + edit });
    const page = await open(id);
    const route = "/api/v1/projects/" + id + "/models";
    const before = paths.length;
    await openSavedModels(page);
    await page.getByRole("textbox", { name: "Model", exact: true }).fill("Manual bar");
    const gate = await hold(page, route, "POST");
    await page.getByRole("button", { name: "Save As", exact: true }).click();
    const { model } = await gate.wait();
    const length = await openSpan(page);
    if (edit !== "navigate") {
      await length.fill("1.7");
      await length.blur();
      assert.equal(await length.inputValue(), "1.7");
    }
    if (edit === "revert") {
      await length.fill("1.2");
      await length.blur();
    }
    await gate.deliver();
    await waitForGuiTransition(page);
    const outcome = await selection(page);
    assert.equal(outcome, edit === "navigate" ? model.latest_version_id : null, edit);
    const current = Number(await length.inputValue());
    assert.equal(current, edit === "length" ? 1.7 : 1.2);
    const saved = await request("projects/" + id + "/bundle");
    assert.equal(saved.models.length, 1);
    assert.equal(saved.model_versions.length, 1);
    const [row] = saved.model_versions;
    assert.equal(row.version_id, model.latest_version_id);
    for (const [field, expected] of Object.entries(freshBar)) assert.equal(row.payload[field], expected, field);
    assert.deepEqual(await pending(page), []);
    assert.deepEqual(paths.slice(before), [["POST", route]]);
    await page.screenshot({ path: dir + "/" + edit + ".png" });
    await page.close();
    rows.push({ edit, project: id, version: row.version_id, selected: outcome, savedM: row.payload.length, editorM: current });
    console.log(edit, row.version_id, current, outcome);
  }
  return rows;
}

async function run({ api, frontend }) {
  async function request(route, body) {
    const r = await fetch(api + "/api/v1/" + route, {
      method: body ? "POST" : "GET", headers: { "content-type": "application/json" },
      redirect: "error", signal: AbortSignal.timeout(15_000), body: JSON.stringify(body),
    });
    assert.equal(r.status, body ? 201 : 200);
    return r.json();
  }
  const { project: { project_id: projectId } } = await request("projects", { name: "Window recovery" });
  const bundle = () => request("projects/" + projectId + "/bundle");
  const lookup = async intent => (await request("checkpoints/model/" + projectId + "/" + intent.requestId)).checkpoint;
  const paths = [], errors = [], holds = [];
  const browser = await launchStudyBrowser();
  const dir = await mkdtemp("outputs/checkpoint-windows-");
  console.log(dir);
  try {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 820 } });
    ctx.on("request", r => {
      const { pathname } = new URL(r.url());
      if (!pathname.startsWith("/api/") || pathname === "/api/v1/security-events") return;
      if (!["GET", "OPTIONS", "HEAD"].includes(r.method())) paths.push([r.method(), pathname]);
    });
    const open = async (id = projectId) => {
      const page = await ctx.newPage();
      page.on("pageerror", error => errors.push(error.name + ": " + error.message));
      page.setDefaultTimeout(15_000);
      await page.goto(frontend + "/?newProject=blank&desktopLanguage=en", { waitUntil: "networkidle" });
      await page.waitForFunction(() => window.__kyuubikiGui?.state().projectCatalogLoaded);
      await invoke(page, "project/select", { projectId: id });
      await page.evaluate(id => window.__kyuubikiPwdt.waitForState({ selectedProjectId: id }), id);
      return page;
    };
    const hold = async (page, url, method = "GET") => {
      const gate = await holdCommitted(page, url, method);
      holds.push(gate);
      return gate;
    };
    const create = "/api/v1/projects/" + projectId + "/models";
    const write = async page => {
      const gate = await hold(page, create, "POST");
      const result = settle(invoke(page, "model/saveAs", { name }));
      const { model } = await gate.wait(result);
      const rows = await pending(page);
      assert.equal(rows.length, 1);
      const entry = rows[0];
      const committed = await lookup(entry);
      assert.equal(committed.status, "committed");
      assert.equal(committed.model_id, model.model_id);
      assert.equal(committed.version_id, model.latest_version_id);
      return { gate, result, entry, committed };
    };
    const a = await open(), b = await open(), c = await open(), d = await open();
    await openSavedModels(a);
    const editor = a.getByRole("textbox", { name: "Model", exact: true });
    const manual = "Manual draft";
    const before = await selection(a);
    const first = await write(a);
    for (const page of [b, c, d]) assert.deepEqual(await pending(page), [first.entry]);
    const key = first.entry.key;
    const checkHold = await hold(c, "/api/v1/checkpoints/model/" + projectId + "/" + first.entry.requestId);
    const openHold = await hold(d, versionRoute(first.committed.version_id));
    const previous = await selection(d);
    const checkResult = settle(invoke(c, "model/checkPendingSave", { key }));
    const openResult = settle(invoke(d, "model/openRecoveredSave", { key }));
    await checkHold.wait(checkResult);
    await openHold.wait(openResult);
    await invoke(b, "model/acknowledgeSave", { key });
    assert.deepEqual(await pending(b), []);
    const second = await write(b);
    assert.notEqual(second.entry.key, key);
    assert.notEqual(second.entry.requestId, first.entry.requestId);
    assert.notEqual(second.committed.model_id, first.committed.model_id);
    assert.notEqual(second.committed.version_id, first.committed.version_id);
    await editor.fill(manual);
    await a.waitForFunction(label => window.__kyuubikiGui.state().loadedModelName === label, manual);
    await first.gate.deliver();
    const original = await first.result;
    await openHold.deliver();
    await checkHold.deliver();
    const stale = [await checkResult, await openResult];
    for (const outcome of stale) assert.match(outcome.error ?? "", /checkpoint:pending_not_found/);
    assert.equal(await selection(d), previous, "stale open may not switch the editor");
    for (const page of [a, b, c, d]) assert.deepEqual(await pending(page), [second.entry]);
    const oldSelection = await selection(a);
    console.log({ original: original.error ?? "delivered", before, oldSelection, stale: stale.length });
    assert.equal(await editor.inputValue(), manual, "delayed Save As must not rename the operator draft");
    assert.equal(oldSelection, before, "delayed Save As must not bind the operator draft to old geometry");
    assert.equal(original.value?.contextChanged, true);
    await b.close();
    await a.close();
    await c.close();
    await d.close();
    const reopened = await open();
    assert.deepEqual(await pending(reopened), [second.entry]);
    await openSavedModels(reopened);
    const currentEditor = reopened.getByRole("textbox", { name: "Model", exact: true });
    for (const stage of ["version", "receipt"]) {
      const path = stage === "receipt" ? "/api/v1/checkpoints/model/" + projectId + "/" + second.entry.requestId
        : versionRoute(second.committed.version_id);
      const initial = await selection(reopened);
      const opening = await hold(reopened, path);
      const read = settle(invoke(reopened, "model/openRecoveredSave", { key: second.entry.key }));
      await opening.wait(read);
      const label = "Changed during " + stage;
      await currentEditor.fill(label);
      await reopened.waitForFunction(text => window.__kyuubikiGui.state().loadedModelName === text, label);
      await opening.deliver();
      const outcome = await read;
      assert.equal(await reopened.evaluate(() => window.__kyuubikiGui.state().loadedModelName), label,
        "recovery replaced a newer draft during " + stage);
      assert.equal(await currentEditor.inputValue(), label);
      assert.equal(await selection(reopened), initial);
      assert.match(outcome.error ?? "", /checkpoint:context_changed|WORKBENCH_CONTEXT_CHANGED/);
      assert.deepEqual(await pending(reopened), [second.entry]);
    }
    const panel = reopened.locator("[data-checkpoint-recovery-panel]");
    await panel.locator("summary").click();
    await panel.getByRole("button", { name: "Check receipt", exact: true }).click();
    await panel.locator('[data-checkpoint-recovery-status="committed"]').waitFor();
    await reopened.screenshot({ path: dir + "/committed.png" });
    await panel.getByRole("button", { name: "Open saved version", exact: true }).click();
    await reopened.evaluate(id => window.__kyuubikiPwdt.waitForState({ selectedVersionId: id }), second.committed.version_id);
    assert.deepEqual(await pending(reopened), [second.entry]);
    await invoke(reopened, "model/acknowledgeSave", { key: second.entry.key });
    assert.deepEqual(await pending(reopened), []);
    await reopened.screenshot({ path: dir + "/reopened.png" });
    const saved = await bundle();
    assert.equal(saved.models.length, 2);
    assert.equal(saved.model_versions.length, 2);
    const versions = [first, second].map(x => x.committed.version_id);
    assert.deepEqual(saved.model_versions.map(v => v.version_id).sort(), [...versions].sort());
    assert.deepEqual(paths, [["POST", create], ["POST", create]]);
    assert.deepEqual(errors, []);
    const evidence = { projectId, versions, distinctModels: 2, writes: paths.length, staleRejections: stale.length,
      oldSelection, final: await selection(reopened), windowsClosed: 4, pending: (await pending(reopened)).length };
    await reopened.close();
    evidence.toolbar = await toolbarControls({ open, hold, request, paths, dir });
    evidence.append = await appendControl({ open, hold, request, paths, dir });
    evidence.totalWrites = paths.length;
    assert.equal(evidence.totalWrites, 8);
    assert.deepEqual(errors, []);
    await writeFile(dir + "/receipts.json", JSON.stringify(evidence, null, 2) + "\n", { flag: "wx" });
    console.log(JSON.stringify(evidence));
  } finally {
    for (const gate of holds) gate.abort();
    await browser.close();
  }
}

await withStudyServices(run);
