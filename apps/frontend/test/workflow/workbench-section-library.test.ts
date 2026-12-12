import assert from "node:assert/strict";
import test from "node:test";
import { editSection, projectSections, reconcileSections, restoreSections, savedSections, sectionAssets }
  from "../../src/lib/workbench/section-library.ts";

const profile = { shape: "rectangle", width: 50, height: 100, rotated: false } as const;
function frame() {
  return { elements: ["col-A", "beam", "col-B"].map(id => ({
    id, area: 0.007, moment_of_inertia: 1e-6, section_modulus: 1e-4, section_depth: 0.04, temperature_gradient_y: -10,
  })) };
}

function shared() {
  return editSection(frame(), [0, 2], "thermalFrame", { kind: "create", name: " Columns ", profile });
}

test("a named section updates exactly its users, even with reordered rows, and is not part of wire data", () => {
  const before = shared();
  assert.deepEqual(sectionAssets(before)[0].member_ids, ["col-A", "col-B"]);
  const ordered = { ...before, elements: [before.elements[1], before.elements[2], before.elements[0]] };
  const after = editSection(ordered, [1], "thermalFrame",
    { kind: "update", id: 1, name: "Turned", profile: { ...profile, rotated: true } });
  assert.equal(after.elements[0], before.elements[1]);
  for (const row of after.elements.slice(1)) {
    assert.equal(row.section_depth, 0.05);
    assert.equal(row.temperature_gradient_y, -10);
    assert.equal(row.area, before.elements[0].area);
    assert.equal(row.moment_of_inertia * 4, before.elements[0].moment_of_inertia);
    assert.equal(row.section_modulus * 2, before.elements[0].section_modulus);
  }
  assert.equal(sectionAssets(before)[0].name, "Columns");
  assert.equal(before.elements[0].section_depth, 0.1);
  assert.deepEqual(JSON.parse(JSON.stringify(after)), { elements: after.elements });
});

test("relinking never duplicates users; detaching keeps numeric values and only unused assets can be deleted", () => {
  const model = shared();
  const attached = editSection(model, [1, 2], "thermalFrame", { kind: "link", id: 1 });
  assert.deepEqual(sectionAssets(attached)[0].member_ids, ["col-A", "col-B", "beam"]);
  assert.equal(editSection(attached, [0], "thermalFrame", { kind: "link", id: 1 }), attached);
  assert.equal(editSection(attached, [0], "thermalFrame", { kind: "remove", id: 1 }), attached);
  const other = editSection(attached, [2], "thermalFrame", { kind: "create", name: "Other", profile });
  assert.equal(other.elements, attached.elements);
  assert.deepEqual(sectionAssets(other).map(item => item.member_ids), [["col-A", "beam"], ["col-B"]]);
  const independent = editSection(other, [0, 2], "thermalFrame", { kind: "detach" });
  assert.equal(independent.elements, other.elements);
  assert.deepEqual(sectionAssets(independent).map(item => item.member_ids), [["beam"], []]);
  const cleaned = editSection(independent, [0], "thermalFrame", { kind: "remove", id: 2 });
  assert.equal(sectionAssets(cleaned).length, 1);
  assert.deepEqual(sectionAssets(cleaned)[0].member_ids, ["beam"]);
});

test("one-off and manual numeric changes detach while other edits preserve links; reused IDs never regain links", () => {
  const model = shared();
  const oneOff = editSection(model, [2], "thermalFrame", { kind: "once", profile: { shape: "round", diameter: 60 } });
  assert.deepEqual(sectionAssets(oneOff)[0].member_ids, ["col-A"]);
  const next = reconcileSections(model, { ...model, elements: model.elements.map((row, i) =>
    i === 0 ? { ...row, area: 0.4 } : { ...row, temperature_gradient_y: 30 }) }, "thermalFrame");
  assert.deepEqual(sectionAssets(next)[0].member_ids, ["col-B"]);
  const reverted = reconcileSections(next, { ...next, elements: model.elements }, "thermalFrame");
  assert.deepEqual(sectionAssets(reverted)[0].member_ids, ["col-B"]);
  const removed = reconcileSections(reverted, { ...reverted, elements: reverted.elements.slice(0, 2) }, "thermalFrame");
  const reused = reconcileSections(removed, { ...removed, elements: model.elements }, "thermalFrame");
  assert.deepEqual(sectionAssets(reused)[0].member_ids, []);
});

test("duplicate names, stale selections and invalid edits do not consume a checkpoint", () => {
  const model = shared();
  const run = (indices: number[], name: string) =>
    editSection(model, indices, "thermalFrame", { kind: "create", name, profile });
  for (const name of ["", "  ", "COLumns ", "x".repeat(81), "a\nb"]) assert.equal(run([0], name), model);
  for (const selection of [[], [0, 0], [0, 3], [-1]]) assert.equal(run(selection, "OK"), model);
  assert.equal(editSection(model, [1], "thermalFrame", { kind: "update", id: 1, name: "Other", profile }), model);
  assert.equal(editSection(model, [0], "thermalFrame", { kind: "link", id: 9 }), model);
  assert.equal(editSection(model, [0], "thermalFrame", { kind: "update", id: 1, name: "Columns", profile }), model);
});

test("restore validates profiles against SI fields, IDs and schema before attaching any definitions", () => {
  const original = shared();
  const detached = () => JSON.parse(JSON.stringify(original)) as ReturnType<typeof frame>;
  const data = savedSections(original).section_library!;
  const [item] = data.assets;
  const valid = detached();
  restoreSections("thermal_frame_2d", valid, JSON.parse(JSON.stringify(data)));
  assert.deepEqual(sectionAssets(valid), sectionAssets(original));
  for (const invalid of [
    null, { ...data, schema_version: 2 }, { ...data, assets: [item, item] },
    { ...data, assets: [item, { ...item, id: 2, name: "Conflict" }] },
    { ...data, assets: [{ ...item, profile: { ...profile, width: "50" } }] },
    { ...data, assets: [{ ...item, profile: { ...profile, rotated: true } }] },
    { ...data, assets: [{ ...item, member_ids: ["col-A", "col-A"] }] },
    { ...data, assets: [{ ...item, member_ids: ["missing"] }] },
  ]) {
    const target = detached();
    assert.throws(() => restoreSections("thermal_frame_2d", target, invalid), /section_library/);
    assert.equal(sectionAssets(target).length, 0);
  }
  assert.throws(() => restoreSections("plane_quad_2d", valid, data), /section_library/);
  const conflict = detached();
  conflict.elements[0].section_depth *= 2;
  assert.throws(() => restoreSections("thermal_frame_2d", conflict, data), /section_library/);
  assert.deepEqual(savedSections(frame()), {});
});

test("project choices exclude other projects, the current model, and malformed dimensions", () => {
  const source = { name: "Source", model_id: "src", project_id: "p", payload: savedSections(shared()) };
  const models = [source, { ...source, project_id: "other" }, { ...source, model_id: "active" },
    { ...source, model_id: "bad", payload: { section_library: {
      schema_version: 1, assets: [{ name: "bad", profile: { ...profile, width: -1 } }],
    } } }];
  assert.deepEqual(projectSections(models, null, "active"), []);
  const [item] = projectSections(models, "p", "active");
  assert.deepEqual(projectSections(models, "p", "active"), [{ key: item.key, source: "Source", name: "Columns", profile }]);
  const another = { ...source, model_id: "other" };
  const reordered = projectSections([another, source], "p", "active");
  assert.notEqual(reordered[0].key, item.key);
  assert.equal(reordered[1].key, item.key);
});
