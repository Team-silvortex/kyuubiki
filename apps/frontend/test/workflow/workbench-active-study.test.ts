import test from "node:test";
import { readFileSync } from "node:fs";
import { directMeshMethodForStudyKind, normalizeDirectMeshStudyInput } from "../../src/lib/runtime-gateway/direct-mesh-study-contract.ts";
import assert from "node:assert/strict";
import * as m from "../../src/components/workbench/workbench-defaults.ts";
import type { StudyKind, StudyModelInputs } from "../../src/lib/models/modeler-types.ts";
import { parsePlaygroundModel } from "../../src/lib/models/model-import.ts";
import { createRuntimeApiClient } from "../../src/lib/api/runtime-client.ts";
import { buildStudyModelPayload, exportStudyModel, serializeCurrentModel } from "../../src/lib/models/modeler-export.ts";
import { createStudyRunBackendServiceFromRuntimeClient } from "../../src/lib/workbench/study-run-backend-service.ts";

// The SDK catalog is a cross-check, never a source of new GUI permissions.
type Binding = { kind: string; method?: string; slug?: string; alias?: string };
const catalog: Binding[] = JSON.parse(readFileSync(new URL("../../../../sdks/fem-solvers.json", import.meta.url), "utf8"));

const models = {
  axial_bar_1d: ["axialForm", m.defaultAxial],
  heat_bar_1d: ["heatBarModel", m.defaultHeatBar1d],
  thermal_bar_1d: ["thermalBarModel", m.defaultThermalBar1d],
  torsion_1d: ["torsionModel", m.defaultTorsion1d],
  beam_1d: ["beamModel", m.defaultBeam1d],
  thermal_beam_1d: ["thermalBeamModel", m.defaultThermalBeam1d],
  frame_2d: ["frameModel", m.defaultFrame2d],
  thermal_frame_2d: ["thermalFrameModel", m.defaultThermalFrame2d],
  spring_1d: ["springModel", m.defaultSpring1d],
  spring_2d: ["spring2dModel", m.defaultSpring2d],
  spring_3d: ["spring3dModel", m.defaultSpring3d],
  truss_2d: ["trussModel", m.defaultTruss],
  truss_3d: ["truss3dModel", m.defaultTruss3d],
  thermal_truss_2d: ["thermalTrussModel", m.defaultThermalTruss2d],
  thermal_truss_3d: ["thermalTruss3dModel", m.defaultThermalTruss3d],
  plane_triangle_2d: ["planeModel", m.defaultPlaneTriangle],
  plane_quad_2d: ["planeModel", m.defaultPlaneQuad],
  thermal_plane_triangle_2d: ["planeModel", m.defaultThermalPlaneTriangle],
  thermal_plane_quad_2d: ["planeModel", m.defaultThermalPlaneQuad],
  electrostatic_plane_triangle_2d: ["planeModel", m.defaultElectrostaticPlaneTriangle],
  electrostatic_plane_quad_2d: ["planeModel", m.defaultElectrostaticPlaneQuad],
  heat_plane_triangle_2d: ["heatPlaneModel", m.defaultHeatPlaneTriangle],
  heat_plane_quad_2d: ["heatPlaneModel", m.defaultHeatPlaneQuad],
} as const satisfies Record<StudyKind, readonly [keyof StudyModelInputs, unknown]>;

test("a non-editor task cannot enter the study payload or routing path", () => {
  for (const name of ["operator_task", "electrostatic_bar_1d", "bar_1d", "toString", "__proto__"]) {
    const kind = name as StudyKind;
    assert.throws(() => directMeshMethodForStudyKind(kind), /Unsupported study/);
    assert.throws(() => normalizeDirectMeshStudyInput(kind, { nodes: [], elements: [] }), /Unsupported study/);
  }
});

test("linked materials resolve once, even after durable input passes the gateway again", () => {
  for (const kind of ["beam_1d", "thermal_beam_1d", "frame_2d", "thermal_frame_2d",
    "truss_2d", "thermal_truss_2d", "truss_3d", "thermal_truss_3d"] as const) {
    const sample = models[kind][1];
    const input = {
      nodes: sample.nodes,
      elements: sample.elements.map(e => ({ ...e, youngs_modulus: 9e9, material_id: "alloy" })),
      materials: [{ id: "alloy", name: "test", youngs_modulus: 66e9 }],
      selection_sets: [{ name: "editor only" }],
      load_cases: [{ name: "editor only" }],
    };
    const wire = normalizeDirectMeshStudyInput(kind, input);
    assert.ok("nodes" in wire);
    assert.deepEqual(Object.keys(wire).sort(), ["elements", "nodes"]);
    assert.deepEqual(wire.elements, sample.elements.map(({ material_id, ...e }) => ({ ...e, youngs_modulus: 66e9 })));
    assert.deepEqual(normalizeDirectMeshStudyInput(kind, wire), wire);
    assert.equal(input.elements[0].youngs_modulus, 9e9);
  }
});

test("only thermal planes default missing temperature deltas and material zero is respected", () => {
  for (const kind of ["plane_triangle_2d", "plane_quad_2d", "thermal_plane_triangle_2d", "thermal_plane_quad_2d"] as const) {
    const sample = models[kind][1];
    const input = {
      nodes: sample.nodes.map(node => ({ ...node, temperature_delta: undefined })),
      elements: sample.elements.map(e => ({ ...e, material_id: "alloy" })),
      materials: [{ id: "alloy", name: "alloy", youngs_modulus: 70e9, poisson_ratio: 0 }],
    };
    const wire = normalizeDirectMeshStudyInput(kind, input);
    assert.ok("nodes" in wire);
    for (const node of wire.nodes) {
      assert.equal(Reflect.get(node, "temperature_delta"), kind.startsWith("thermal_") ? 0 : undefined);
    }
    for (const element of wire.elements) {
      assert.equal(Reflect.get(element, "poisson_ratio"), 0);
      assert.equal(Reflect.get(element, "youngs_modulus"), 70e9);
    }
    assert.equal(input.nodes[0].temperature_delta, undefined);
  }
});

test("a missing requested model never falls back to a different editor or an empty document", () => {
  const common = { name: "trial", material: "custom", youngsModulusGpa: 70 };
  const axial = { length: 1, area: 0.01, elements: 2, tip_force: 200, youngs_modulus_gpa: 70 };
  assert.throws(() => exportStudyModel("beam_1d", { ...common, axial }), /beam_1d/);
  assert.throws(() => buildStudyModelPayload("truss_3d", common), /truss_3d/);
});

test("the saved document is detached from later edits and matches the downloadable model", () => {
  const beam = structuredClone(m.defaultBeam1d);
  const data = { name: "trial", material: "custom", youngsModulusGpa: 70, beam };
  const saved = buildStudyModelPayload("beam_1d", data);
  const download = exportStudyModel("beam_1d", data);
  beam.nodes[0].x += 1;
  assert.deepEqual(saved, JSON.parse(download));
  assert.notDeepEqual(saved.nodes, beam.nodes);
});

for (const studyKind of Object.keys(models) as StudyKind[]) {
  test(studyKind + ": project submission and readback respect one injected runtime", async t => {
    const row = catalog.find(entry => [entry.kind, entry.alias].includes(studyKind));
    assert.ok(row, "missing solver binding for " + studyKind);
    const method = row.method ?? "solve_" + row.kind;
    assert.equal(directMeshMethodForStudyKind(studyKind), method);
    const slug = row.slug ?? method.slice("solve_".length).replaceAll("_", "-");
    const [key, sample] = models[studyKind];
    const source = { studyKind, [key]: sample } as StudyModelInputs;
    t.mock.method(globalThis, "fetch", () => assert.fail("submission bypassed the injected client"));
    const calls: string[] = [];
    const client = createRuntimeApiClient(async <T>(url: string, init?: RequestInit) => {
      calls.push(init?.method + " " + url);
      if (init?.method === "POST") {
        assert.equal(new Headers(init.headers).get("Content-Type"), "application/json");
        const body = JSON.parse(String(init.body));
        assert.deepEqual([body.project_id, body.model_version_id], ["p", "v"]);
        if ("nodes" in sample) {
          assert.equal(body.nodes.length, sample.nodes.length);
          assert.equal(body.elements.length, sample.elements.length);
        } else {
          assert.equal(body.youngs_modulus_gpa, sample.youngsModulusGpa);
          assert.equal(body.tip_force, sample.tipForce);
        }
      }
      return { job: { job_id: "trial" } } as T;
    });
    const service = createStudyRunBackendServiceFromRuntimeClient(client);
    const created = await service.submitRun({
      ...source, selectedProjectId: "p", selectedVersionId: "v", frontendRuntimeMode: "orchestrated_gui",
      directMeshEndpointsText: "", directMeshSelectionMode: "healthiest",
    });
    assert.equal(created.backend, "orchestrated");
    await service.fetchJob(created.envelope.job.job_id);
    assert.deepEqual(calls, ["POST /api/v1/fem/" + slug + "/jobs", "GET /api/v1/jobs/trial"]);
  });
  test(studyKind + ": save and execution agree without accessing an inactive editor", async () => {
    const [key, sample] = models[studyKind];
    // There are deliberately no other meshes available to silently fall back to.
    const source = { studyKind, [key]: sample } as StudyModelInputs;
    const saved = serializeCurrentModel({
      ...source, loadedModelName: "trial", activeMaterial: "70", parametric: m.defaultParametric,
    }, n => Math.round(n * 1000) / 1000);
    assert.equal(saved.kind, studyKind);
    assert.equal(saved.name, "trial");
    assert.equal(parsePlaygroundModel(JSON.stringify(saved)).kind, studyKind);

    // Stop at the transport boundary. This checks payload selection, not a solve.
    const intercepted = Error("payload captured");
    let received: Record<string, unknown> | undefined;
    const client = createRuntimeApiClient(async (url, init) => {
      assert.equal(url, "/api/direct-mesh/solve");
      assert.equal(init?.method, "POST");
      const payload = JSON.parse(String(init.body));
      assert.equal(payload.study_kind, studyKind);
      received = payload.input;
      throw intercepted;
    });
    // An injected adapter must not need to understand editor material palettes.
    let adapterInput: Record<string, unknown> | undefined;
    const service = createStudyRunBackendServiceFromRuntimeClient({
      ...client,
      createDirectMeshSolve<TResult>(...args: Parameters<typeof client.createDirectMeshSolve>) {
        adapterInput = structuredClone(args[1]);
        return client.createDirectMeshSolve<TResult>(...args);
      },
    });
    await assert.rejects(service.submitRun({
      ...source, selectedProjectId: "p", selectedVersionId: "v", frontendRuntimeMode: "direct_mesh_gui",
      directMeshEndpointsText: "tcp://127.0.0.1:5298,tcp://127.0.0.1:5299", directMeshSelectionMode: "healthiest",
    }), error => error === intercepted);
    assert.ok(received);
    assert.deepEqual(JSON.parse(JSON.stringify(normalizeDirectMeshStudyInput(studyKind, received))), received);
    assert.ok(!("model_version_id" in received) && !("project_id" in received));
    assert.ok(adapterInput);
    if ("nodes" in sample) {
      assert.deepEqual(JSON.parse(JSON.stringify(adapterInput)), received);
      assert.ok(!("materials" in adapterInput));
      const ids = (rows: unknown) => (rows as Array<{id:string}>).map(row => row.id);
      for (const field of ["nodes", "elements"] as const) {
        assert.deepEqual(ids(saved[field]), ids(sample[field]));
        assert.deepEqual(ids(received[field]), ids(sample[field]));
      }
    } else {
      assert.equal(adapterInput.youngs_modulus_gpa, sample.youngsModulusGpa);
      assert.equal(saved.tip_force, sample.tipForce);
      assert.equal(received.tip_force, sample.tipForce);
      assert.equal(received.youngs_modulus, sample.youngsModulusGpa * 1e9);
    }
  });
}
