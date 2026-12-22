import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import JSZip from "jszip";
import { exportProjectBundle } from "../../src/lib/models/modeler-export.ts";
import {
  exportProjectBundleZip, parseProjectBundleFile, parseProjectBundleJson,
} from "../../src/lib/projects/project-format.ts";
import {
  attachedScripts, emptyProjectLese, LESE_FILE_BYTES, newLeseGuid, parseProjectLese, remapProjectLese,
  removeLeseAsset, saveLeseAsset, type LeseAsset, type ProjectLese,
} from "../../src/lib/projects/project-lese.ts";

const source = readFileSync(new URL("../../examples/leselang/read-active-project.lese", import.meta.url), "utf8");
const script = { guid: newLeseGuid(), name: "Selection.lese", source };
const models = ["beam", "frame"];
const assets = saveLeseAsset(emptyProjectLese(), script, [null, ...models], models);
function project(lese?: ProjectLese) {
  const project = { project_id: "p", name: "Demo", inserted_at: "", updated_at: "" };
  return exportProjectBundle({
    project, lese, modelVersions: [],
    models: models.map(model_id => ({
      ...project, model_id, kind: "truss_2d", model_schema_version: "kyuubiki.model/v1", payload: {},
    })),
  });
}

const path = "Assets/Scripts/Selection.lese";
async function archive() {
  return JSZip.loadAsync(await (await exportProjectBundleZip(project(assets))).arrayBuffer());
}
async function read(zip: JSZip) {
  return parseProjectBundleFile(new File([await zip.generateAsync({ type: "arraybuffer" })], "demo.kyuubiki"));
}

test("a Lese file is a single project asset with independent bindings to multiple owners", async () => {
  assert.deepEqual(parseProjectBundleJson(project(assets)).lese, assets);
  const zip = await archive();
  const manifest = JSON.parse(await zip.file("project.json")!.async("string"));
  assert.deepEqual(manifest.lese.scripts, [{ guid: script.guid, name: script.name }]);
  assert.equal(await zip.file(path)!.async("string"), source);
  const meta = JSON.parse(await zip.file(path + ".meta")!.async("string"));
  assert.equal(meta.guid, script.guid);
  assert.equal(meta.path, path);
  const catalog = JSON.parse(await zip.file("ProjectSettings/asset-catalog.json")!.async("string"));
  assert.deepEqual(catalog.filter((item: any) => item.kind === "lese_script"), [meta]);
  const refs = JSON.parse(await zip.file("ProjectSettings/asset-references.json")!.async("string"));
  assert.deepEqual(refs.filter((ref: any) => ref.relation === "lese_binding"),
    ["p", ...models].map(id => ({
      from_guid: catalog.find((item: any) => item.source_id === id && ["model", "project"].includes(item.kind)).guid,
      relation: "lese_binding", to_guid: script.guid,
    })));
  assert.deepEqual((await read(zip)).lese, assets);
  const edited = "// 修改后的脚本\r\n" + source;
  zip.file(path, edited);
  const parsed = await read(zip);
  assert.equal(parsed.lese?.scripts[0].source, edited);
  const again = await exportProjectBundleZip(JSON.stringify(parsed));
  const reloaded = await parseProjectBundleFile(new File([again], "moved.kyuubiki"));
  assert.deepEqual(reloaded.lese, parsed.lese);
  assert.deepEqual(reloaded.asset_references, refs);
});

test("rename and detach preserve the file identity, and only model bindings are remapped", () => {
  const renamed = saveLeseAsset(assets, { ...script, name: "Renamed.lese" }, [null, ...models], models);
  assert.equal(renamed.scripts.length, 1);
  assert.deepEqual(renamed.bindings, assets.bindings);
  assert.deepEqual(remapProjectLese(renamed, new Map([["frame", "a"], ["beam", "b"]])).bindings,
    [null, "b", "a"].map(model_id => ({ script_guid: script.guid, model_id })));
  assert.throws(() => remapProjectLese(renamed, new Map([["frame", "a"]])), /target/);
  const detached = saveLeseAsset(assets, script, [], models);
  assert.deepEqual(detached.scripts, assets.scripts);
  assert.deepEqual(detached.bindings, []);
  assert.deepEqual(removeLeseAsset(assets, script.guid), emptyProjectLese());
});

test("portable script names, UTF-8 budget, strict fields, and unambiguous targets", () => {
  const invalid = (patch: Partial<LeseAsset>) => () => saveLeseAsset(assets, { ...script, ...patch }, models, models);
  for (const name of ["../aaa.lese", "C:\\a.lese", "a/child.lese", ".lese", "Nul.lese", "com7.lese", "a.py"]) {
    assert.throws(invalid({ name }), /name/);
  }
  for (const bad of ["", "\x00", "\uD800", " \n ", "雪".repeat(LESE_FILE_BYTES / 2)]) {
    assert.throws(invalid({ source: bad }), /source|size/);
  }
  assert.throws(invalid({ source: 'let api_key = "test-only"' }), /sensitive/);
  assert.throws(invalid({ name: "selection.lese", guid: newLeseGuid() }), /duplicate/);
  assert.throws(() => parseProjectLese({ ...assets, key: "extra" }, models), /format/);
  assert.throws(() => parseProjectLese(assets, ["beam", "beam"]), /target/);
  assert.throws(() => parseProjectLese(assets, ["beam"]), /target/);
  assert.throws(() => parseProjectLese({ ...assets, scripts: [] }, models), /target/);
  assert.throws(() => saveLeseAsset(assets, script, [null, null], models), /duplicate/);
  const large = Array.from({ length: 5 }, (_, i) => ({
    ...script, name: "file" + i + ".lese", guid: newLeseGuid(), source: "a".repeat(LESE_FILE_BYTES),
  }));
  assert.throws(() => parseProjectLese({ ...assets, scripts: large }, models), /size/);
  assert.equal(parseProjectBundleJson(project()).lese, undefined);
});

test("missing files, ambiguous sources and mismatched metadata do not silently detach or rebind", async () => {
  for (const mutate of [
    (zip: JSZip) => zip.remove(path),
    (zip: JSZip) => zip.remove(path + ".meta"),
    (zip: JSZip) => zip.file(path + ".meta", JSON.stringify({ guid: newLeseGuid() })),
    (zip: JSZip) => zip.file("Assets/Scripts/Extra.lese", source),
    (zip: JSZip) => zip.file(path, new Uint8Array([0xC0, 0xAF])),
    (zip: JSZip) => zip.file(path, "a".repeat(LESE_FILE_BYTES + 1)),
    (zip: JSZip) => zip.file("project.json", project(assets)),
    (zip: JSZip) => zip.remove(path).file("Assets/Scripts/../Scripts/Selection.lese", source),
  ]) {
    await assert.rejects(read(mutate(await archive())), /Invalid project Lese assets/);
  }
});

test("model bindings are explicit and independent of order, name and project scope", () => {
  const other = { ...script, guid: newLeseGuid(), name: "Other.lese" };
  const withOther = saveLeseAsset(assets, other, ["beam"], models);
  const changed = saveLeseAsset(withOther, { ...script, source: "// updated\n" + source }, ["frame", null, "beam"], models);
  assert.deepEqual(changed.bindings, withOther.bindings);
  assert.deepEqual(attachedScripts(changed, "beam"), changed.scripts);
  assert.deepEqual(attachedScripts(changed, "frame"), [changed.scripts[0]]);
  assert.deepEqual(attachedScripts(changed, null), [changed.scripts[0]]);
  assert.deepEqual(attachedScripts(changed, "not-a-model"), []);
  assert.deepEqual(attachedScripts(saveLeseAsset(assets, script, [null], models), "frame"), []);
});

test("asset catalog, root and reference graph cannot disagree about the same script", async () => {
  for (const file of ["project.json", "ProjectSettings/asset-catalog.json", "ProjectSettings/asset-references.json"]) {
    const zip = await archive();
    const value = JSON.parse(await zip.file(file)!.async("string"));
    if (file === "project.json") value.lese.bindings.pop();
    else if (file.endsWith("catalog.json")) value.find((item: any) => item.kind === "lese_script").source_id = "other";
    else value.find((item: any) => item.relation === "lese_binding").from_guid = "other";
    zip.file(file, JSON.stringify(value));
    await assert.rejects(read(zip), /Invalid project Lese assets/);
  }
  const stale = await read(await archive());
  delete stale.lese;
  assert.throws(() => parseProjectBundleJson(JSON.stringify(stale)), /Invalid project Lese assets/);
});
