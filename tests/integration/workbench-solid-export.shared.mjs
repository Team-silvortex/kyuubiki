import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { invoke } from "./workbench-ui-project-fixture.shared.mjs";
import { checkLengthThickness, checkSymmetricAxes, checkSymmetricLength, prepareSplitCases } from "./workbench-solid-split.shared.mjs";

export async function openSolidExport(page) {
  await page.evaluate(()=>window.__kyuubikiPwdt.openSidebar("model"));
  await page.evaluate(()=>window.__kyuubikiPwdt.openTabs({modelTab:"tools",modelToolsPage:"generate"}));
  const card=page.locator("[data-solid-face-card]"), panel=card.locator("[data-solid-automation]");
  for (const el of [card,panel]) {
    if (await el.getAttribute("open")===null) await el.locator(":scope > summary").click();
  }
  return panel;
}

export async function downloadPlan(page,panel,name,expected) {
  const [download]=await Promise.all([
    page.waitForEvent("download"),
    panel.getByRole("button",{name:/Export 3 jobs/}).click(),
  ]);
  assert.equal(download.suggestedFilename(),name);
  const path=await download.path();
  assert.deepEqual(JSON.parse(await readFile(path,"utf8")),expected);
  return path;
}

const grids=[[2,1,1],[1,2,1],[1,1,2],[4,2,2],[2,4,2],[2,2,4],[8,2,2]];
export async function directionalJobs(page,grant,reference222) {
  const prepare=grid=>invoke(page,"model/prepareSolidFaceWorkflow",{...grant,grid});
  for (const invalid of [[],[1,2],[1,2,4,8],[3,2,2],[8,8,8],[1,"2",1],null])
    await assert.rejects(prepare(invalid),/solid (grid divisions|refinement)/);
  await assert.rejects(prepare([8,8,2]),/at most 225 nodes/);
  const jobs=[];
  for (const grid of grids) {
    const {graph,input_artifacts}=await prepare(grid);
    assert.equal(input_artifacts.seed.nodes.length,grid.reduce((p,n)=>p*(n+1),1));
    jobs.push({graph,input_artifacts});
  }
  const refAt=nx=>jobs[grids.findIndex(([x,y,z])=>x===nx&&y===2&&z===2)];
  const quadratic=[];
  for (const grid of [[8,2,4],[8,4,4]]) {
    const {graph,input_artifacts}=await invoke(page,"model/prepareSolidFaceWorkflow",{...grant,grid,tetSplit:"symmetric_y",elementOrder:"P2"});
    quadratic.push({graph,input_artifacts});
  }
  return {directions:jobs,quadratic,...await prepareSplitCases(page,grant,[reference222,refAt(4),refAt(8)])};
}

export async function checkNativeExports(t,original,rotated,jobs,quadratic) {
  const dir=await mkdtemp(join(tmpdir(),"kyuubiki-solid-directions-"));
  try {
    const directions=join(dir,"jobs.json");
    await writeFile(directions,JSON.stringify(jobs));
    const python=process.env.KYUUBIKI_SOLID_REFERENCE_PYTHON;
    const changes=await runNativeChecks(t,original,rotated,directions,python?dir:"",quadratic);
    if (python) {
      const script=fileURLToPath(new URL("../../scripts/check-solid-pressure-reference.py",import.meta.url));
      const {stdout}=await promisify(execFile)(python,["-I",script,directions,dir],{timeout:120_000});
      const {mixed_difference_nm:mixed,grids,width_change_pct:width}=JSON.parse(stdout);
      for (const key of ["B_nm","center_uz_nm"]) {
        const native=changes[key].mixed_difference;
        assert.ok(Math.abs(mixed["reference_"+key]-native)<1e-8*Math.abs(native),
          "independent mixed difference at "+key);
      }
      // Study-specific screening of the two independent X/Z refinement paths.
      const joint=grids["8x2x4"].order_comparison;
      const candidate=JSON.parse(await readFile(new URL("../fixtures/solid-pressure-p2-width-reference.json",import.meta.url),"utf8"));
      for (const [grid,{dofs_before_constraints,...expected}] of Object.entries(candidate.grids)) {
        const {P2,P2_dofs}=grids[grid].order_comparison;
        assert.equal(P2_dofs,dofs_before_constraints);
        for (const [key,value] of Object.entries(expected)) {
          assert.ok(Math.abs(P2[key]/value-1)<=candidate.same_mesh_relative_tolerance,
            "same-mesh P2 reference: "+grid+" / "+key);
          assert.ok(Math.abs(width.P2[key])<candidate.width_change_screen_pct,"P2 width change: "+key);
        }
      }
      for (const grid of ["8x2x2","4x2x4"]) {
        const parent=grids[grid].order_comparison;
        for (const key of ["B_nm","bottom_mid_nm","center_nm","center_uz_nm","energy_uJ"]) {
          assert.ok(Math.abs(joint.P2[key]/parent.P2[key]-1)<0.02,"P2 change at "+grid+" / "+key);
          if (key!=="energy_uJ") assert.ok(Math.abs(joint.P1[key]/parent.P1[key]-1)>0.02);
        }
      }
      t.diagnostic("solid-independent-reference="+stdout.trim());
    }
  } finally {await rm(dir,{recursive:true,force:true});}
}

async function runNativeChecks(t,original,rotated,directions,referenceDir,quadratic) {
  const {stdout}=await promisify(execFile)("cargo",["test","--locked","--offline","--manifest-path",
    "workers/rust/Cargo.toml","-p","kyuubiki-engine","--test","solid_adjacent_faces",
    "workbench_exports::browser_downloads_solve_in_both_orientations","--","--exact","--ignored","--nocapture"],{
    cwd:fileURLToPath(new URL("../../",import.meta.url)),
    env:{...process.env,KYUUBIKI_TEST_SOLID_ORIGINAL:original,KYUUBIKI_TEST_SOLID_ROTATED:rotated,KYUUBIKI_TEST_SOLID_DIRECTIONS:directions,
      KYUUBIKI_TEST_SOLID_REFERENCE_DIR:referenceDir,KYUUBIKI_TEST_SOLID_P2:quadratic},
    timeout:180_000,
  });
  assert.match(stdout,/1 passed; 0 failed/);
  const lines=stdout.split("\n");
  const refinements=lines.filter(line=>line.startsWith("solid-refinement="));
  const bases=refinements.map(line=>JSON.parse(line.slice("solid-refinement=".length)));
  assert.deepEqual(bases.map(row=>row.nodes),[8,27,125]);
  const measured=lines.filter(line=>line.startsWith("solid-direction=")).map(line=>JSON.parse(line.slice("solid-direction=".length)));
  assert.deepEqual(measured.map(row=>row.grid),grids);
  const lengthSeries=[bases[1],...measured.filter(row=>row.grid[0]>=4)];
  assert.deepEqual(lengthSeries.map(row=>row.grid),[[2,2,2],[4,2,2],[8,2,2]]);
  for (const row of lengthSeries) {
    assert.equal(row.B.method,"node");
    assert.equal(row.end_center.method,"node");
  }
  // Only this fixed two-pressure case: compare increments at material points, not successive peak nodes.
  for (const read of [r=>r.B.norm_nm,r=>r.end_center.norm_nm,r=>Math.abs(r.B_uz_nm),
                      r=>Math.abs(r.end_center.u_nm[2]),r=>r.energy_uJ]) {
    const [a,b,c]=lengthSeries.map(read);
    assert.ok(c>b && b>a && c-b<b-a,"expected positive but narrowing fixed-width refinement increments");
  }
  const finest=lengthSeries[2];
  assert.deepEqual(finest.peak_xyz_m,[2,1,0]);
  assert.equal(finest.peak_ties,1);
  assert.ok(finest.peak_nm>finest.B.norm_nm);
  assert.ok(Math.abs(finest.inherited.old_winner_now_nm-finest.B.norm_nm)<1e-10);
  for (const [i,base] of bases.slice(0,2).entries()) {
    const branches=measured.slice(3*i,3*i+3);
    for (const row of [base,...branches]) {
      assert.deepEqual(row.peak_xyz_m,[2,0,0]);
      assert.equal(row.peak_ties,1);
    }
    // This observation belongs to this specific two-pressure reference case.
    for (const key of ["B_uz_nm","B_bottom_uz_nm"]) {
      const [x,y,z]=branches.map(row=>Math.abs(row[key]-base[key]));
      assert.ok(x>Math.max(y,z),"expected length-sensitive displacement at B: "+key);
    }
  }
  const splits=lines.filter(line=>line.startsWith("solid-width-split="));
  const variants=splits.map(line=>JSON.parse(line.slice("solid-width-split=".length)));
  assert.deepEqual(variants.map(row=>row.variant),["reference","mirror_y","symmetric_y"]);
  assert.deepEqual(variants.map(row=>row.peak_sites_m),[[[2,1,0]],[[2,0,0]],[[2,0.5,0]]]);
  const [ref,mirror,symmetric]=variants;
  assert.ok(ref.center_uy_nm>0 && mirror.center_uy_nm<0);
  assert.ok(Math.abs(symmetric.center_uy_nm)<1e-9*symmetric.peak_nm);
  assert.ok(Math.abs(symmetric.B_nm-symmetric.opposite_nm)<1e-9*symmetric.peak_nm);
  const rowsFor=prefix=>lines.filter(line=>line.startsWith(prefix)).map(line=>JSON.parse(line.slice(prefix.length)));
  const nativeP2=rowsFor("solid-native-p2=");
  assert.deepEqual(nativeP2.map(row=>row.grid),["8x2x4","8x4x4"]);
  t.diagnostic("solid-native-p2="+JSON.stringify(nativeP2));
  const length=rowsFor("solid-symmetric-length=");
  checkSymmetricLength(length);
  const transverse=rowsFor("solid-symmetric-transverse=");
  checkSymmetricAxes(length[1],length[2],transverse);
  const changes=checkLengthThickness(length[1],length[2],transverse[1],rowsFor("solid-symmetric-combined="));
  t.diagnostic("solid-length-thickness-changes="+JSON.stringify(changes));
  for (const line of lines.filter(line=>/^(grid|solid-refinement|solid-direction|solid-width-split|solid-symmetric-(?:length|transverse|combined|width))=/.test(line))) t.diagnostic(line);
  return changes;
}
