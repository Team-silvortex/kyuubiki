import assert from "node:assert/strict";
import test from "node:test";
import { serializeResultCsv } from "../../src/lib/workbench/result-csv.ts";
import { downloadWorkbenchResultCsv } from "../../src/components/workbench/workbench-result-export-controller.ts";

const sample = {
  nodes: [{ index: 0, id: 'a,"b"\r\nend', x: 0, y: 1, z: 2, ux: 0, uy: -0.001, uz: 0.002 }],
  elements: [{ index: 0, id: "s", node_i: 0, node_j: 1, length: 1, extension: 0.01, force: -5 }],
};

test("3D springs export force, not truss stress, and quote user names", () => {
  const csv = serializeResultCsv("spring_3d", null, sample);
  assert.match(csv, /index,id,x,y,z,ux,uy,uz\n0,"a,""b""\r\nend",0,1,2,0,-0.001,0.002/);
  assert.match(csv, /index,id,node_i,node_j,length,extension,force\n0,s,0,1,1,0.01,-5$/);
  assert.doesNotMatch(csv, /stress/);
});

test("optional result fields are included only when present; unrelated data stays private", () => {
  const withEnergy = {
    nodes: sample.nodes,
    elements: [{ ...sample.elements[0], strain_energy: 0.025, note: "extra" }],
  };
  const csv = serializeResultCsv("spring_3d", null, withEnergy);
  assert.match(csv, /force,strain_energy\n0,s,0,1,1,0.01,-5,0.025$/);
  assert.doesNotMatch(csv, /note|extra/);
});

test("missing required result fields cannot produce an empty or mislabeled download", () => {
  const messages: string[] = [];
  for (const result of [null, sample, { nodes: [], elements: [] }]) {
    downloadWorkbenchResultCsv({
      studyKind: "truss_3d", loadedModelName: "trial", job: null, result,
      labels: { noResultToExport: "missing", resultCsvDownloaded: "downloaded", resultJsonDownloaded: "json" },
      setMessage: text => messages.push(text),
      downloadTextFile: () => assert.fail("a wrong-kind file must not be saved"),
    });
  }
  assert.deepEqual(messages, ["missing", "missing", "missing"]);
});
