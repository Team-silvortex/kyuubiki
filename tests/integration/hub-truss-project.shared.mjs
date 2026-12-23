import assert from "node:assert/strict";
import path from "node:path";
import {
  cli, cmd, exportProject, get, importCopy, locate, manager, owner, projectHarness, revision, vmSource,
} from "./workbench-project-lese.shared.mjs";

const review = [{ name:"Review.lese", source:vmSource }];
function checkSources(lese, assets, scripts, modelId) {
  assert.equal(lese.scripts.length, assets.length);
  assert.equal(lese.bindings.length, assets.length);
  assert.equal(scripts.length, assets.length);
  for (const {name,source} of assets) {
    const file = lese.scripts.find(s => s.name === name);
    const entry = scripts.find(s => s.path === "Assets/Scripts/" + name);
    assert.ok(file && entry && file.guid === entry.guid);
    assert.equal(entry.bytes, Buffer.byteLength(source));
    assert.equal(file.source, source);
    assert.deepEqual(lese.bindings.filter(b => b.script_guid === file.guid),
      [{script_guid:file.guid, model_id:modelId}]);
  }
}

// Follow the actual study out of the editor; no jobs or versions are seeded here.
export async function checkStudyProject(browser, { frontend, api }, out, doc, solves, assets = review) {
  const { open, errors, jobs, writes, audits } = projectHarness(browser);
  const id = doc.jobGroup, original = doc.designs[0].results[0].modelId;
  const file = path.join(out, "Study.kyuubiki");
  const bundle = project => get(api + "/api/v1/projects/" + project + "/bundle");
  const before = await bundle(id);
  assert.equal(before.models.length, 1);
  assert.equal(before.jobs.length, solves.length);
  assert.equal(before.results.length, solves.length);
  assert.equal(before.model_versions.length, solves.length);
  let page = await open(frontend, "en");
  try {
    await cmd(page, "project/select", { projectId:id });
    await manager(page);
    await page.locator('[data-workbench-library-tab="models"]').click();
    await page.locator('.sidebar-card:has([data-workbench-library-model-page="saved"]) button.history-item').click();
    await locate(page, "open").click();
    await revision(page, 0);
    assert.ok(assets.length && new Set(assets.map(a => a.name)).size === assets.length);
    for (const [i,{ name, source }] of assets.entries()) {
      await locate(page, "file").setInputFiles({ name, mimeType:"text/plain", buffer:Buffer.from(source) });
      await page.waitForFunction(expected => document.querySelector('[data-project-lese="name"]')?.value === expected, name);
      assert.equal(await locate(page, "source").inputValue(),source.replace(/\r\n?/g, "\n"));
      assert.ok(await owner(page, original).isChecked());
      assert.equal(await locate(page, "project").isChecked(), false);
      await locate(page, "save").click();
      await revision(page, i+1);
    }
    await locate(page, "close").click();
    const inventory = await cmd(page, "project/listScripts", {});
    const info = await exportProject(page, file);
    assert.equal(info.project_id, id);
    assert.equal(info.active_model_id, original);
    assert.equal(info.active_version_id, before.models[0].latest_version_id);
    assert.equal(info.version_count, solves.length);
    assert.equal(info.job_count, solves.length);
    assert.equal(info.result_count, solves.length);
    assert.equal(info.lese_binding_count, assets.length);
    assert.deepEqual(info.lese_scripts, inventory.scripts);
    for (const script of info.lese_scripts) assert.deepEqual(script.model_ids, [original]);
    checkSources((await bundle(id)).lese, assets, inventory.scripts, original);
    assert.equal(JSON.parse(await cli("validate", file, "--json")).ok, true);
    await page.context().close();

    const beforeReview = writes.length, beforeAudit = audits.length;
    page = await open(frontend, "en");
    await manager(page);
    await page.locator('[data-workbench-library-project-page="exchange"]').click();
    await page.locator('[data-workbench-library-project-action="inspect-results"]').setInputFiles(file);
    const panel = page.locator('[data-workbench-archive="open"]');
    const select = panel.locator("select");
    await select.waitFor();
    assert.equal(await select.locator("option").count(), solves.length);
    for (const row of solves) {
      await select.selectOption(row.jobId);
      const details = async index => {
        const box = panel.locator("details").nth(index);
        if (!await box.evaluate(el => el.open)) await box.locator("summary").click();
        return JSON.parse(await box.locator("pre").innerText());
      };
      const job = await details(0);
      assert.deepEqual([job.project_id, job.job_id, job.worker_id, job.model_version_id, job.status],
        [id, row.jobId, row.workerId, row.versionId, "completed"]);
      assert.deepEqual(await details(1), row.result);
    }
    await panel.locator('[data-workbench-archive="close"]').click();
    const readOnlyWrites = writes.length - beforeReview;
    const reviewAudits = audits.slice(beforeAudit);
    assert.equal(readOnlyWrites, 0, "archive review must not mutate the project");

    const copy = await importCopy(page, file, id);
    const after = await bundle(copy);
    assert.equal(after.models.length, 1);
    const newId = after.models[0].model_id;
    assert.notEqual(newId, original);
    assert.equal(after.jobs.length, 0, "import is not a new run");
    assert.equal(after.results.length, 0);
    const versions = project => [...project.model_versions].sort((a,b) => a.version_number - b.version_number);
    assert.deepEqual(versions(after).map(v => v.payload), versions(before).map(v => v.payload));
    assert.equal(after.models[0].latest_version_id, versions(after).at(-1).version_id);
    assert.equal(after.model_versions.some(v => solves.some(row => v.version_id === row.versionId)), false);
    assert.ok(after.model_versions.every(v => v.project_id === copy && v.model_id === newId));
    checkSources(after.lese, assets, inventory.scripts, newId);
    assert.deepEqual((await cmd(page, "project/listScripts", {})).scripts,
      inventory.scripts.map(script => ({ ...script, model_ids:[newId] })));
    assert.deepEqual(jobs, []);
    assert.deepEqual(errors, []);
    return { project:id, copy, scripts:info.lese_scripts, newId, readOnlyWrites, reviewAudits, reviewed:solves.length,
      versions:after.model_versions.length, newJobs:jobs.length };
  } catch (error) {
    if (!page.isClosed()) await page.screenshot({ path:path.join(out,"project-error.png") }).catch(() => {});
    throw error;
  } finally {
    await page.context().close();
  }
}

export async function checkStudyRestart(browser, { frontend, api }, transfer, solves, assets = review) {
  const { open, errors, jobs, writes, audits } = projectHarness(browser);
  const page = await open(frontend, "en");
  try {
    const [original] = transfer.scripts;
    for (const [projectId, modelId, expected] of [
      [transfer.project, original.model_ids[0], solves.length],
      [transfer.copy, transfer.newId, 0],
    ]) {
      await cmd(page, "project/select", { projectId });
      const listed = await cmd(page, "project/listScripts", {});
      assert.equal(listed.projectId, projectId);
      assert.deepEqual(listed.scripts, transfer.scripts.map(script => ({ ...script, model_ids:[modelId] })));
      const saved = await get(api + "/api/v1/projects/" + projectId + "/bundle");
      checkSources(saved.lese, assets, transfer.scripts, modelId);
      assert.equal(saved.model_versions.length, transfer.versions);
      assert.equal(saved.jobs.length, expected);
      assert.equal(saved.results.length, expected);
    }
    for (const row of solves) {
      const { job, result } = await get(api + "/api/v1/jobs/" + encodeURIComponent(row.jobId));
      assert.deepEqual([job.project_id, job.job_id, job.worker_id, job.model_version_id, job.status],
        [transfer.project, row.jobId, row.workerId, row.versionId, "completed"]);
      assert.deepEqual(result, row.result);
    }
    assert.deepEqual(writes, []);
    assert.deepEqual(jobs, []);
    assert.deepEqual(errors, []);
    return { projects:2, matchedJobs:solves.length, projectWrites:writes.length, newJobs:jobs.length, audits };
  } finally { await page.context().close(); }
}
