// Opt-in browser + native project tools + disposable SQLite. No installed services or API credentials.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  cli, cmd, exportProject, get, importCopy, locate, manager, owner, projectHarness, revision, scripts, vmSource,
} from "./workbench-project-lese.shared.mjs";
import { ROOT } from "./desktop-shell-regression.shared.mjs";
import { withStudyRestart } from "./hub-research-live.shared.mjs";
import { launchStudyBrowser } from "./hub-research.shared.mjs";
import { runPython } from "./workbench-pwdt-script.shared.mjs";
import { runPanelLese } from "./workbench-panel-leselang.shared.mjs";

const root = process.env.KYUUBIKI_LESELANG_ROOT;
assert.ok(root, "Set KYUUBIKI_LESELANG_ROOT to the pinned built Lese checkout");
const outputDir = path.join(ROOT, "outputs");
await mkdir(outputDir, { recursive: true });
const out = await mkdtemp(path.join(outputDir, "project-lese-"));
console.log("Artifacts: " + path.relative(ROOT, out));
const output = name => path.join(out, name);

async function layout(p, width, height, suffix = "") {
  await p.setViewportSize({ width, height });
  const ok = await locate(p, "editor").evaluate(view => {
    const bounds = view.getBoundingClientRect();
    const footer = view.querySelector("footer").getBoundingClientRect();
    return bounds.left >= 0 && bounds.top >= 0 && bounds.bottom <= innerHeight + 1 && bounds.right <= innerWidth + 1 &&
      footer.bottom <= bounds.bottom && view.scrollWidth <= view.clientWidth + 1 &&
      [...view.querySelectorAll("section,aside,fieldset")].every(item => item.scrollWidth <= item.clientWidth + 1);
  });
  await p.screenshot({ path: output("editor-" + width + suffix + ".png") });
  assert.ok(ok, "script editor must fit " + width + suffix);
}

async function verifyLocales(open, frontend, id, name, models) {
  const languages = ["en", "de", "ar", "ta"];
  for (const language of languages) {
    const tab = await open(frontend, language);
    try {
      await cmd(tab, "project/select", { projectId: id });
      await scripts(tab, 3);
      const view = locate(tab, "editor");
      assert.equal(await view.getAttribute("lang"), language);
      assert.equal(await view.getAttribute("dir"), language === "ar" ? "rtl" : "ltr");
      assert.equal(await locate(tab, "source").getAttribute("dir"), "ltr");
      assert.equal(await locate(tab, "source").inputValue(), vmSource);
      assert.equal(await locate(tab, "name").inputValue(), name);
      assert.ok(await locate(tab, "project").isChecked());
      for (const key of models) assert.ok(await owner(tab, key).isChecked());
      await layout(tab, 1330, 820, "-" + language);
      await layout(tab, 390, 740, "-" + language);
      await locate(tab, "name").fill("Unsaved.lese");
      await locate(tab, "save").click({ trial: true });
      await locate(tab, "close").click();
      await layout(tab, 320, 568, "-" + language + "-discard");
      await locate(tab, "cancel").click();
      assert.equal(await locate(tab, "name").inputValue(), "Unsaved.lese");
      await locate(tab, "close").click();
      await locate(tab, "confirm").click();
      await view.waitFor({ state: "detached" });
    } catch (error) {
      await tab.screenshot({ path: output("error-" + language + ".png") }).catch(() => {});
      throw error;
    } finally { await tab.context().close(); }
  }
  return languages;
}

async function verifyPython(open, frontend, id, revision, scripts) {
  if (!process.env.KYUUBIKI_PANEL_PYODIDE_DIST) return "not requested";
  const tab = await open(frontend, "en");
  try {
    await cmd(tab, "project/select", { projectId: id });
    await runPython(tab, "list-project-scripts.py", "lese-inventory:");
    const outputLines = (await tab.locator("pre.script-panel__output").allTextContents()).join("\n");
    const line = outputLines.split("\n").find(text => text.includes("lese-inventory:"));
    assert.ok(line);
    const result = JSON.parse(line.split("lese-inventory:").at(-1));
    assert.deepEqual(result, { projectId: id, revision, scripts });
    return "matched native inventory";
  } catch (error) {
    await tab.screenshot({ path: output("error-pwdt.png") }).catch(() => {});
    throw error;
  } finally { await tab.context().close(); }
}

async function verifyPendingSelection(page, rows, ids) {
  await rows.nth(1).waitFor({state:"attached"});
  const current = await page.evaluate(() => window.__kyuubikiPwdt.state().selectedModelId);
  assert.ok(ids.includes(current));
  const next = ids.find(id => id !== current);
  const path = "/api/v1/models/" + next;
  let intercept;
  const blocked = new Promise(resolve => { intercept = resolve; });
  await page.route("**" + path, route => intercept(route), { times: 1 });
  const [request] = await Promise.all([
    blocked,
    rows.and(page.locator("button:not(.history-item--active)")).click(),
    page.waitForRequest(req => new URL(req.url()).pathname === path && req.method() === "GET"),
  ]);
  try {
    assert.equal(await page.evaluate(() => window.__kyuubikiPwdt.state().selectedModelId), current);
    assert.equal(await locate(page, "open").isDisabled(), true, "cannot edit the previous model while loading its replacement");
    assert.equal(await page.getByRole("button", {name:"Delete model", exact:true}).isDisabled(), true);
    page.once("dialog", dialog => dialog.accept());
    await assert.rejects(cmd(page, "model/deleteSelected", {}), /WORKBENCH_CONTEXT_CHANGED/);
  } finally {
    await request.continue();
  }
  await page.waitForFunction(id => window.__kyuubikiPwdt.state().selectedModelId === id, next);
  await locate(page, "open").click();
  await revision(page, 5);
  assert.ok(await locate(page, "filter").isChecked());
  await locate(page, "close").click();
  return next;
}

async function detachOnModelRemoval(page, ids, guid) {
  await owner(page, ids[0]).check();
  await locate(page, "project").uncheck();
  await locate(page, "save").click();
  await revision(page, 5);
  await locate(page, "close").click();
  await page.locator('[data-workbench-library-tab="models"]').click();
  const rows = page.locator('.sidebar-card:has([data-workbench-library-model-page="saved"]) button.history-item');
  const selectedOwner = await verifyPendingSelection(page, rows, ids);
  const remaining = new Set(ids);
  for (const rev of [6, 7]) {
    await rows.nth(remaining.size - 1).waitFor({state:"attached"});
    assert.equal(await rows.count(), remaining.size);
    if (rev === 7) await rows.first().click();
    await rows.and(page.locator(".history-item--active")).waitFor();
    const selected = await page.evaluate(() => window.__kyuubikiPwdt.state().selectedModelId);
    if (rev === 6) assert.equal(selected, selectedOwner);
    assert.ok(remaining.delete(selected));
    if (rev === 6) await page.getByRole("button", { name:"Delete model", exact:true }).click();
    else {
      page.once("dialog", dialog => dialog.accept());
      await cmd(page, "model/deleteSelected", {});
    }
    await rows.nth(remaining.size).waitFor({state:"detached"});
    const listed = await cmd(page, "project/listScripts", {});
    assert.equal(listed.revision, rev);
    assert.equal(listed.scripts.length, 1);
    assert.equal(listed.scripts[0].guid, guid);
    assert.equal(listed.scripts[0].project, false);
    assert.deepEqual(listed.scripts[0].model_ids, [...remaining]);
  }
  const detached = await exportProject(page, output("Detached.kyuubiki"));
  assert.equal(detached.model_count, 0);
  assert.equal(detached.lese_script_count, 1);
  assert.equal(detached.lese_binding_count, 0);
  assert.equal(detached.lese_scripts[0].guid, guid);
  await scripts(page, 7);
  assert.equal(await locate(page, "source").inputValue(), vmSource);
}

async function reuseDetachedAsset(open, frontend, previous, guid) {
  const page = await open(frontend, "en");
  try {
    await manager(page);
    await page.locator('[data-workbench-library-project-page="exchange"]').click();
    const project = await importCopy(page, output("Detached.kyuubiki"), previous);
    const inventory = async () => {
      const { scripts: files, projectId } = await cmd(page, "project/listScripts", {});
      assert.equal(projectId, project);
      assert.equal(files.length, 1);
      assert.equal(files[0].guid, guid);
      return files[0];
    };
    const detached = await inventory();
    assert.equal(detached.project, false);
    assert.deepEqual(detached.model_ids, []);
    await scripts(page, 1);
    assert.equal(await locate(page, "source").inputValue(), vmSource);
    assert.equal(await page.locator("[data-lese-model]").count(), 0);
    await locate(page, "project").check();
    await locate(page, "save").click();
    await revision(page, 2);
    await locate(page, "close").click();

    const { modelId } = await cmd(page, "model/saveAs", { name: "Test frame" });
    assert.ok(modelId);
    assert.deepEqual(await inventory(), { ...detached, project:true }, "a reused model name must not inherit an attachment");
    await scripts(page, 2);
    assert.equal(await owner(page, modelId).isChecked(), false);
    await owner(page, modelId).check();
    await locate(page, "save").click();
    await revision(page, 3);
    await locate(page, "close").click();
    const attached = { ...detached, project:true, model_ids:[modelId] };
    assert.deepEqual(await inventory(), attached);
    const info = await exportProject(page, output("Reattached.kyuubiki"));
    assert.deepEqual(info.lese_scripts, [attached]);
    return { project, modelId, bindings:info.lese_binding_count };
  } catch (error) {
    await page.screenshot({ path: output("error-reattach.png") }).catch(() => {});
    throw error;
  } finally { await page.context().close(); }
}

async function run({ frontend, api }) {
  const browser = await launchStudyBrowser();
  const { errors, jobs, open } = projectHarness(browser);
  let p;
  const data = id => api + "/api/v1/projects/" + id;
  const read = async id => (await get(data(id) + "/lese")).script_set;
  const save = async (p, n) => { await locate(p, "save").click(); await revision(p, n); };
  try {
    p = await open(frontend, "zh");
    const { projectId: id } = await cmd(p, "project/create", { name: "Cantilever laboratory" });
    assert.ok(id);
    const { modelId: one } = await cmd(p, "model/saveAs", { name: "Test frame" });
    const { modelId: two } = await cmd(p, "model/saveAs", { name: "Test frame" });
    assert.ok(one && two && one !== two);
    await scripts(p, 0);
    await locate(p, "file").setInputFiles({ name: "Observation.lese", mimeType: "text/plain", buffer: Buffer.from(vmSource) });
    await locate(p, "source").waitFor();
    assert.ok(await locate(p, "project").isChecked());
    assert.equal(await owner(p, two).isChecked(), false);
    await owner(p, one).check();
    await locate(p, "project").uncheck();
    await save(p, 1);
    const scoped = await read(id);
    assert.deepEqual(scoped.lese.bindings, [{ script_guid: scoped.lese.scripts[0].guid, model_id: one }]);
    await locate(p, "close").click();
    await p.locator('[data-workbench-library-tab="models"]').click();
    await locate(p, "open").click();
    await revision(p, 1);
    assert.ok(await locate(p, "filter").isChecked());
    assert.equal(await p.locator("[data-script-guid]").count(), 0);
    assert.equal(await locate(p, "source").count(), 0);
    await locate(p, "new").click();
    assert.ok(await owner(p, two).isChecked());
    assert.equal(await locate(p, "project").isChecked(), false);
    await locate(p, "delete").click();
    await locate(p, "confirm").click();
    assert.equal(await locate(p, "source").count(), 0);
    assert.deepEqual(await read(id), scoped);
    await locate(p, "filter").uncheck();
    assert.equal(await locate(p, "source").inputValue(), vmSource);
    await owner(p, two).check();
    await locate(p, "project").check();
    await save(p, 2);
    await locate(p, "filter").check();
    assert.equal(await p.locator("[data-script-guid]").count(), 1);
    assert.equal((await read(id)).lese.scripts[0].guid, scoped.lese.scripts[0].guid);
    const first = await read(id);
    assert.equal(first.lese.bindings.length, 3);
    assert.equal(first.lese.scripts[0].source, vmSource);
    const name = "ActiveProject.lese";
    await locate(p, "name").fill(name);
    await locate(p, "source").press("Control+s");
    await revision(p, 3);
    const renamed = await read(id);
    assert.equal(renamed.lese.scripts[0].guid, first.lese.scripts[0].guid);
    assert.equal(renamed.lese.scripts[0].name, name);
    assert.deepEqual(renamed.lese.bindings, first.lese.bindings);
    assert.equal((await get(data(id) + "/bundle")).model_versions.length, 2);
    for (const [w, h] of [[1330,820],[860,620],[390,740]]) await layout(p,w,h);
    await p.setViewportSize({ width: 1330, height: 820 });
    await locate(p, "close").click();

    const { versionId } = await cmd(p, "model/save", { name: "Test frame" });
    assert.ok(versionId);
    const title = p.locator('.sidebar-card:has([data-workbench-library-model-page="saved"]) .form-grid input');
    await title.fill("Revised layout");
    await cmd(p, "model/renameSelectedVersion", {});
    const originalBundle = await get(data(id) + "/bundle");
    assert.equal(originalBundle.model_versions.length, 3);
    assert.equal(originalBundle.model_versions.find(v => v.version_id === versionId).name, "Revised layout");
    assert.deepEqual(originalBundle.models.map(m => m.name), ["Test frame", "Test frame"]);
    const languages = await verifyLocales(open, frontend, id, name, [one, two]);
    assert.deepEqual(await read(id), renamed);
    const zip = output("Original.kyuubiki");
    const inspect = await exportProject(p, zip);
    assert.equal(inspect.lese_script_count, 1);
    assert.equal(inspect.lese_binding_count, 3);
    const listed = await cmd(p, "project/listScripts", {});
    assert.deepEqual(listed.scripts, inspect.lese_scripts);
    assert.equal(listed.revision, 3);
    const pwdt = await verifyPython(open, frontend, id, listed.revision, inspect.lese_scripts);
    assert.deepEqual(listed.scripts, [{ guid: first.lese.scripts[0].guid, path: "Assets/Scripts/" + name,
      bytes: Buffer.byteLength(vmSource), project: true, model_ids: [one, two].sort() }]);
    assert.equal(JSON.parse(await cli("validate", zip, "--json")).ok, true);
    const dir = output("Moved");
    await cli("unpack", zip, "--out", dir);
    const unpacked = JSON.parse(await readFile(path.join(dir, "project.json"), "utf8"));
    assert.ok(!Object.hasOwn(unpacked.project, "models"));
    assert.ok(unpacked.models.every(m => !Object.hasOwn(m, "versions")));
    assert.equal(unpacked.model_versions.length, 3);
    const sourcePath = path.join(dir, "Assets/Scripts", name);
    assert.equal(await readFile(sourcePath, "utf8"), vmSource);
    const changed = "// Round trip\n" + vmSource;
    await writeFile(sourcePath, changed);
    const moved = output("Edited.kyuubiki");
    await cli("pack", dir, "--out", moved);
    assert.equal(JSON.parse(await cli("validate", moved, "--json")).ok, true);
    await p.context().close();

    p = await open(frontend, "en");
    await manager(p);
    await p.locator('[data-workbench-library-project-page="exchange"]').click();
    const copy = await importCopy(p, moved, id);
    const imported = await get(data(copy) + "/bundle");
    const newIds = imported.models.map(m => m.model_id);
    assert.equal(newIds.length, 2);
    assert.deepEqual(imported.models.map(model => model.name), ["Test frame", "Test frame"],
      "a script owner keeps the model name, not the initial version title");
    assert.ok(newIds.every(key => key !== one && key !== two));
    assert.equal(imported.model_versions.length, 3);
    const revised = imported.model_versions.find(v => v.name === "Revised layout");
    assert.equal(revised?.version_number, 2);
    assert.ok(newIds.includes(revised.model_id));
    assert.equal(imported.models.find(m => m.model_id === revised.model_id).latest_version_id, revised.version_id);
    assert.deepEqual(new Set(imported.lese.bindings.map(link => link.model_id)), new Set([null, ...newIds]));
    assert.equal(imported.lese.scripts[0].guid, first.lese.scripts[0].guid);
    assert.equal(imported.lese.scripts[0].source, changed);
    assert.equal((await read(id)).lese.scripts[0].source, vmSource);
    await scripts(p, 1);
    assert.equal(await locate(p, "source").inputValue(), changed.trimEnd() + "\n");
    for (const key of newIds) assert.ok(await owner(p, key).isChecked());
    await locate(p, "source").fill(vmSource);
    await save(p, 2);
    await locate(p, "close").click();
    const bound = await read(copy);
    const after = await cmd(p, "project/listScripts", {});
    assert.equal(after.projectId, copy);
    assert.deepEqual(after.scripts, [{ ...listed.scripts[0], model_ids: [...newIds].sort() }]);
    const projectScript = after.scripts.find(script => script.project);
    const verifiedSource = bound.lese.scripts.find(script => script.guid === projectScript.guid).source;
    assert.equal(verifiedSource, vmSource);
    const controls = await p.evaluateHandle(() => window.__kyuubikiProjectLeseObservation());
    try {
      const observed = await runPanelLese(p, root, "read-active-project.lese", null, undefined, controls, verifiedSource);
      assert.equal(observed.value, copy);
      assert.equal(observed.clicks, 0);
    } finally { await controls.dispose(); }

    const other = await open(frontend, "en");
    await cmd(other, "project/select", { projectId: copy });
    await scripts(other, 2);
    await scripts(p, 2);
    await owner(p, newIds[0]).uncheck();
    await save(p, 3);
    await locate(other, "name").fill("Conflicting.lese");
    await locate(other, "save").click();
    await other.locator('[data-notice="conflict"]').waitFor();
    assert.equal(await locate(other, "name").inputValue(), "Conflicting.lese");
    assert.equal((await read(copy)).lese.scripts[0].name, name);
    await locate(other, "reload").click();
    await locate(other, "confirm").click();
    await revision(other, 3);
    assert.equal(await locate(other, "name").inputValue(), name);
    await other.context().close();

    // Commit to the disposable database. Damage only the acknowledgement seen by this editor.
    const route = "**/api/v1/projects/" + copy + "/lese";
    let attempts = 0;
    await p.route(route, async r => {
      if (r.request().method() !== "PATCH") return r.continue();
      attempts++;
      const response = await r.fetch({ maxRetries: 0 });
      const body = await response.json();
      assert.equal(body.script_set.revision, 4);
      body.script_set.lese.scripts = [];
      await r.fulfill({ response, json: body });
    });
    await locate(p, "name").fill("Recovered.lese");
    await locate(p, "save").click();
    await p.locator('[data-notice="unavailable"]').waitFor();
    assert.equal(await locate(p, "name").inputValue(), "Recovered.lese");
    assert.equal(await locate(p, "source").inputValue(), vmSource);
    assert.ok(await locate(p, "save").isDisabled());
    assert.ok(await locate(p, "delete").isDisabled());
    await locate(p, "source").press("Control+s");
    assert.equal((await read(copy)).revision, 4);
    await locate(p, "reload").click();
    await locate(p, "confirm").click();
    await revision(p, 4);
    assert.equal(await locate(p, "name").inputValue(), "Recovered.lese");
    assert.equal((await read(copy)).lese.scripts[0].guid, first.lese.scripts[0].guid);
    assert.equal(attempts, 1);
    await p.unroute(route);
    await detachOnModelRemoval(p, newIds, first.lese.scripts[0].guid);

    await locate(p, "delete").click();
    await locate(p, "cancel").click();
    assert.equal((await read(copy)).revision, 7);
    await locate(p, "delete").click();
    await locate(p, "confirm").click();
    await revision(p, 8);
    assert.equal((await read(copy)).lese.scripts.length, 0);
    await locate(p, "close").click();
    assert.deepEqual((await cmd(p, "project/listScripts", {})).scripts, []);
    const reattached = await reuseDetachedAsset(open, frontend, copy, first.lese.scripts[0].guid);
    assert.notEqual(reattached.project, id);
    assert.ok(![one, two, ...newIds].includes(reattached.modelId));
    assert.equal((await read(copy)).lese.scripts.length, 0);
    assert.deepEqual(await read(id), renamed);
    assert.deepEqual(jobs, []);
    assert.deepEqual(errors, []);
    const summary = { guid: first.lese.scripts[0].guid, original: id, imported: copy, owners: newIds,
      ownerNames: imported.models.map(m => m.name), versions: imported.model_versions.length, revisionName: revised.name,
      revisions: [3,8], detachedAfterOwnerRemoval: true, reattached, damagedReceiptWrites: attempts, modelFilter: true, languages, pwdt,
      conflict: "stale draft preserved", readback: copy, solves: jobs.length };
    return summary;
  } catch (error) {
    if (p && !p.isClosed()) {
      await p.screenshot({ path: output("error.png") }).catch(() => {});
      console.error("Script status", (await locate(p,"status").allTextContents()).join(" "), errors);
    }
    throw error;
  } finally { await browser.close(); }
}

async function checkRestart({ frontend }, receipt) {
  const browser = await launchStudyBrowser();
  const { errors, jobs, writes, audits, open } = projectHarness(browser);
  try {
    const page = await open(frontend, "en");
    for (const [projectId, revisionNumber, archive] of [
      [receipt.original, 3, "Original.kyuubiki"],
      [receipt.imported, 8, null],
      [receipt.reattached.project, 3, "Reattached.kyuubiki"],
    ]) {
      const expected = archive ? JSON.parse(await cli("inspect", output(archive), "--json")).lese_scripts : [];
      await cmd(page, "project/select", { projectId });
      assert.deepEqual(await cmd(page, "project/listScripts", {}), {
        ok: true, action: "project/listScripts", projectId, revision: revisionNumber, scripts: expected,
      });
      await scripts(page, revisionNumber);
      if (archive) {
        assert.equal(await locate(page, "source").inputValue(), vmSource);
        assert.equal(await locate(page, "name").inputValue(), path.basename(expected[0].path));
        assert.equal(await locate(page, "project").isChecked(), expected[0].project);
        for (const id of expected[0].model_ids) assert.ok(await owner(page, id).isChecked());
      } else {
        assert.equal(await locate(page, "source").count(), 0, "a deleted asset cannot return after restart");
      }
      await locate(page, "close").click();
    }
    assert.deepEqual(writes, []);
    assert.deepEqual(jobs, []);
    assert.deepEqual(errors, []);
    return { ...receipt, restart: { projects: 3, projectWrites: writes.length, solves: jobs.length, audits } };
  } finally { await browser.close(); }
}

const verified = await withStudyRestart(run, checkRestart);
await writeFile(output("verified.json"), JSON.stringify(verified, null, 2));
console.log(JSON.stringify(verified));
