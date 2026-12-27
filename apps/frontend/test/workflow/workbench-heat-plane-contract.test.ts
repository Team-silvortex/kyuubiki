import assert from "node:assert/strict";
import test from "node:test";
import { resolveSurfaceInput } from "../../src/lib/api/fem-2d-surface-input.ts";
import { parsePlaygroundModel } from "../../src/lib/models/model-import.ts";
import { buildStudyModelPayload } from "../../src/lib/models/modeler-export.ts";
import { normalizeDirectMeshStudyInput } from "../../src/lib/runtime-gateway/direct-mesh-study-contract.ts";
import { sameFieldInput } from "../../src/lib/models/field-input.ts";
import { checkProjectResultInput } from "../../src/lib/projects/project-analysis-reader.ts";

// Coincident nodes on opposite sides are distinct: only the bond transfers heat.
const nodes = [[0,0],[1,0],[1,1],[0,1],[1,0],[2,0],[2,1],[1,1]].map(([x,y],i) => ({
  id: "n" + i, x, y, fix_temperature: x !== 1, temperature: x === 0 ? 85 : x === 2 ? 25 : 0, heat_load: 0,
}));
const bond = { id: "bond", side_a: [1,2], side_b: [4,7], thermal_resistance_m2_k_w: 0.01 };
const spec = { name: "laminate", material: "custom", youngsModulusGpa: 1 };
function plate(quad = true) {
  const faces = quad ? [[0,1,2,3],[4,5,6,7]] : [[0,1,2],[0,2,3],[4,5,6],[4,6,7]];
  const elements = faces.map(([node_i,node_j,node_k,node_l],i) => ({
    id: "e" + i, node_i, node_j, node_k, ...(quad ? {node_l} : {}), thickness: 0.002,
    conductivity: node_i < 4 ? 0.2 : 2,
  }));
  return { nodes, elements, contact_interfaces: [bond] };
}

for (const kind of ["heat_plane_triangle_2d","heat_plane_quad_2d"] as const) {
  test(kind + " keeps heat resistance through save, reopen and both submission routes", () => {
    const input = plate(kind === "heat_plane_quad_2d");
    const loaded = parsePlaygroundModel(JSON.stringify({kind,...input}));
    assert.ok(loaded.kind === kind);
    assert.deepEqual(loaded.model.contact_interfaces, [bond]);
    const saved = buildStudyModelPayload(kind, { ...spec, plane: {
      ...loaded.model, project_id: "source", model_version_id: "old",
    }});
    assert.equal(Object.hasOwn(saved,"project_id"), false);
    assert.equal(Object.hasOwn(saved,"model_version_id"), false);
    assert.ok(sameFieldInput(input,saved));
    const reopened = parsePlaygroundModel(JSON.stringify(saved));
    assert.ok(reopened.kind === kind);
    const mesh = { ...reopened.model, project_id: "p", model_version_id: "v" };
    const expected = { ...input, project_id: "p", model_version_id: "v" };
    assert.deepEqual(resolveSurfaceInput(kind,mesh), expected);
    assert.deepEqual(normalizeDirectMeshStudyInput(kind,mesh), expected);
    assert.deepEqual(mesh.contact_interfaces, [bond]);
  });
}

test("a missing contact is not the same physical input, but an empty contact list is optional on the wire", () => {
  const input = plate();
  const bare = { nodes, elements: input.elements };
  assert.ok(sameFieldInput(bare,{...bare,contact_interfaces:[]}));
  assert.ok(!sameFieldInput(bare,input));
  assert.ok(!sameFieldInput(input,bare));
  for (const change of [{ thermal_resistance_m2_k_w:0.1 }, { side_a:[2,1] }, { id:"different" }]) {
    assert.ok(!sameFieldInput(input,{...bare,contact_interfaces:[{...bond,...change}]}));
  }
  assert.ok(!sameFieldInput(bare,{...bare,contact_interfaces:null}));
});

test("archived heat input is checked against its own interface, not just the job reference", () => {
  const job = { job_id:"a", project_id:"p", model_version_id:"v" };
  const version = {
    version_id:"v", model_id:"m", project_id:"p", kind:"heat_plane_quad_2d", version_number:1,
    name:"sample", model_schema_version:"kyuubiki.model/v1", inserted_at:"", updated_at:"", payload:plate(),
  };
  const input = { ...plate(), ...job };
  assert.doesNotThrow(() => checkProjectResultInput(job,{input},version));
  assert.throws(() => checkProjectResultInput(job,{input:{ ...input, contact_interfaces:[] }}, version), /heat/i);
  assert.throws(() => checkProjectResultInput(job,{input:{ ...input,
    contact_interfaces:[{ ...bond,thermal_resistance_m2_k_w:0.02 }] }}, version), /heat/i);
});

test("invalid contacts cannot be silently discarded, coerced or sent on one route only", () => {
  const kind = "heat_plane_quad_2d";
  for (const contact_interfaces of [null, {}, [null], [bond,bond], ...[
    { id:" " }, { side_a:[1,8] }, { side_b:[7,7] }, { side_a:[1] }, { side_b:[null,1] },
    { thermal_resistance_m2_k_w:0 }, { thermal_resistance_m2_k_w:"0.01" },
  ].map(change=>[{...bond,...change}])]) {
    const data = { ...plate(), contact_interfaces };
    assert.throws(() => parsePlaygroundModel(JSON.stringify({kind,...data})), /contact_interfaces/);
    assert.throws(() => resolveSurfaceInput(kind,data), /contact_interfaces/);
    assert.throws(() => normalizeDirectMeshStudyInput(kind,data), /contact_interfaces/);
  }
});
