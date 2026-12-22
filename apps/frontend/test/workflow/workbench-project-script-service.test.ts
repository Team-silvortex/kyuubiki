import assert from "node:assert/strict";
import test from "node:test";
import {
  emptyProjectLese, leseInventory, newLeseGuid, PROJECT_LESE_VERSION, saveLeseAsset,
} from "../../src/lib/projects/project-lese.ts";
import { createProjectScriptService, ScriptSessionError } from "../../src/lib/workbench/project-script-service.ts";

const file = { guid: newLeseGuid(), name: "Frame.lese", source: "// 读数\r\nfn main() = 23\n" };
const assets = saveLeseAsset(emptyProjectLese(), file, [null, "frame", "bar"], ["bar", "frame"]);
const snapshot = { project_id: "p", revision: 4, lese: assets };
const capture = () => () => true;
const fails = (issue: ScriptSessionError["issue"]) => (error: unknown) =>
  error instanceof ScriptSessionError && error.issue === issue;

test("script discovery and save acknowledgements are scoped to a single project authority", async () => {
  const calls: string[] = [];
  const service = createProjectScriptService(async (url, init) => {
    calls.push(init!.method + " " + url);
    assert.equal(init?.cache, "no-store");
    if (url.endsWith("formats")) return { lese: PROJECT_LESE_VERSION };
    if (init?.method === "PATCH") assert.deepEqual(JSON.parse(String(init.body)), { base_revision: 3, lese: assets });
    return { script_set: snapshot };
  }, capture);
  await service.checkImport();
  const session = service.open("p", ["bar", "frame"]);
  assert.deepEqual(await session.read(), snapshot);
  assert.deepEqual(await session.save(3, assets), snapshot);
  assert.deepEqual(calls, [
    "GET /api/v1/project-asset-formats",
    "GET /api/v1/projects/p/lese",
    "PATCH /api/v1/projects/p/lese",
  ]);
  assert.deepEqual(leseInventory(assets), [{
    guid: file.guid, path: "Assets/Scripts/Frame.lese", bytes: Buffer.byteLength(file.source),
    model_ids: ["bar", "frame"], project: true,
  }]);
});

test("unsupported source formats, stale projects and service changes cannot acknowledge a script import", async () => {
  for (const response of [null, {}, { lese: "kyuubiki.project-lese/v2" }]) {
    await assert.rejects(createProjectScriptService(async () => response, capture).checkImport(), fails("unsupported"));
  }
  let sameHost = true;
  let selected = true;
  let calls = 0;
  const service = createProjectScriptService(async () => {
    calls++;
    return { script_set: snapshot };
  }, () => () => sameHost);
  const session = service.open("p", ["bar", "frame"], () => selected);
  for (const id of ["", ".", ".."]) assert.throws(() => service.open(id, []), fails("authority"));
  const read = session.read();
  selected = false;
  await assert.rejects(read, fails("authority"));
  await assert.rejects(session.save(3, assets), fails("authority"));
  selected = true;
  const save = session.save(3, assets);
  sameHost = false;
  await assert.rejects(save, fails("authority"));
  await assert.rejects(session.read(), fails("authority"));
  assert.equal(calls, 2);
});

test("mismatched receipt, missing owner or lost acknowledgement never confirms a save or triggers a retry", async () => {
  for (const response of [
    null, {}, { script_set: null }, { script_set: { ...snapshot, revision: 3 } },
    { script_set: { ...snapshot, lese: { ...assets, scripts: [] } } },
    { script_set: { ...snapshot, revision: 5 } },
    { script_set: { ...snapshot, project_id: "other" } }, { script_set: { ...snapshot, revision: -1 } },
    { script_set: { ...snapshot, lese: emptyProjectLese() } },
    { script_set: { ...snapshot, lese: { ...assets, bindings: assets.bindings.slice(1) } } },
  ]) {
    let count = 0;
    const session = createProjectScriptService(async () => { count++; return response; }, capture)
      .open("p", ["bar", "frame"]);
    await assert.rejects(session.save(3, assets), fails("receipt"));
    assert.equal(count, 1);
  }
  let count = 0;
  const service = createProjectScriptService(async () => { count++; throw new Error("lost response"); }, capture);
  await assert.rejects(service.open("p", ["bar"]).save(3, assets), /target/);
  assert.equal(count, 0);
  await assert.rejects(service.open("p", ["bar", "frame"]).save(3, assets), /lost response/);
  assert.equal(count, 1);
});

test("same-revision acknowledgements require an observed no-op; a malformed read is not a local edit", async () => {
  const known = { ...snapshot, lese: structuredClone(assets) };
  const session = createProjectScriptService(async () => ({ script_set: known }), capture).open("p", ["bar", "frame"]);
  await assert.rejects(session.save(4, known.lese), fails("receipt"));
  const first = await session.read();
  assert.deepEqual(await session.save(4, first.lese), known);
  first.lese.scripts[0].name = "Changed.lese";
  known.lese.scripts[0].name = "Changed.lese";
  await assert.rejects(session.save(4, first.lese), fails("receipt"));
  known.lese.scripts.length = 0;
  await assert.rejects(session.read(), fails("receipt"));
});

test("stale or contradictory reads cannot replace a fresher script revision", async () => {
  let result = snapshot;
  const session = createProjectScriptService(async () => ({ script_set: result }), capture).open("p", ["bar", "frame"]);
  await session.read();
  result = { ...snapshot, revision: 3 };
  await assert.rejects(session.read(), fails("receipt"));
  result = { ...snapshot, lese: emptyProjectLese() };
  await assert.rejects(session.read(), fails("receipt"));
  result = { ...result, revision: 5 };
  assert.deepEqual(await session.read(), result);
  result = snapshot;
  await assert.rejects(session.save(3, assets), fails("receipt"));
});
