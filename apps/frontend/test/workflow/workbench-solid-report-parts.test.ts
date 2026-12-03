import assert from "node:assert/strict";
import test from "node:test";
import { meshReportParts } from "../../src/lib/scripting/leselang-report-parts.ts";

test("short mesh snapshots are unchanged; longer Unicode reports round trip without splitting code points",()=>{
  const exact="a".repeat(4096);
  assert.deepEqual(meshReportParts(exact),{mesh_report:exact});
  const text="x".repeat(4095)+String.fromCodePoint(0x1f600)+"界".repeat(1400);
  const controls=meshReportParts(text), {bytes,parts,format}=JSON.parse(controls.mesh_report);
  assert.equal(format,"kyuubiki.mesh-report.parts/v1");
  assert.equal(bytes,Buffer.byteLength(text));
  assert.ok(parts.length>=3);
  assert.equal(parts.map((name:string)=>{
    const chunk=controls[name];
    assert.ok(Buffer.byteLength(chunk)<=4096);
    return Buffer.from(chunk).toString("utf8");
  }).join(""),text);
  assert.throws(()=>meshReportParts("a".repeat(62*4096+1)),/budget/);
});
