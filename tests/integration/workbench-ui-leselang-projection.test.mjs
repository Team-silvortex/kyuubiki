import assert from "node:assert/strict";
import { test } from "node:test";
import { usingWorkbench, invoke, openWorkbench, runtime, installProjectWorkbenchTestHooks } from "./workbench-ui-project-fixture.shared.mjs";
import { workbenchUrl } from "./workbench-ui-isolated.shared.mjs";
import { runPanelLese } from "./workbench-panel-leselang.shared.mjs";
import { installProjectionSolver } from "./workbench-ui-pwdt-projection-fixture.shared.mjs";
import { projectField } from "./workbench-leselang-projection.shared.mjs";

const root=process.env.KYUUBIKI_LESELANG_ROOT;
if (root) installProjectWorkbenchTestHooks();
const state=page=>page.evaluate(()=>window.__kyuubikiGui.state());
test("Workbench Lese: inspect and select an electric coupon without writing the populated library",
  {skip:!root,timeout:90000},async()=>{
    await usingWorkbench(async(page,library)=>{
      const url=new URL(workbenchUrl(runtime));
      url.searchParams.set("newProject","blank");
      await page.goto(url.href,{waitUntil:"networkidle"});
      await page.waitForFunction(()=>window.__kyuubikiFieldLeseEntry && window.__kyuubikiGui.state().projectCatalogLoaded);
      const saved=structuredClone(library.models);
      assert.equal((await state(page)).selectedProjectId,null);
      const v=await page.evaluateHandle(()=>window.__kyuubikiFieldLeseEntry("free_potential"));
      const controls=await v.getProperty("controls");
      const run=file=>runPanelLese(page,root,file,null,undefined,controls);
      try {
        const inspect=await run("read-field-study.lese");
        assert.deepEqual(JSON.parse(inspect.value).choices,[{shape:"triangle",fixed:2,free:1},{shape:"quad",fixed:4,free:0}]);
        const request=await run("choose-field-study.lese");
        assert.equal(request.clicks,1);
        assert.equal((await state(page)).studyKind,"axial_bar_1d");
        const confirmed=await v.evaluate((visit,value)=>visit.confirm(value),request.value);
        assert.equal((await run("read-field-study.lese")).value,confirmed);
        assert.equal((await state(page)).studyKind,"electrostatic_plane_triangle_2d");
        assert.equal((await state(page)).selectedProjectId,null);
        assert.deepEqual(library.models,saved);
        assert.deepEqual(runtime.state.projectMutations,[]);
        assert.deepEqual(runtime.state.adminJobs,[]);
      } finally {
        await v.evaluate(visit=>visit.close());
        await controls.dispose();
        await v.dispose();
      }
    });
  });
async function grantFor(page,index,to) {
  const s=await state(page);
  return {from:s.studyKind,to,projectId:s.selectedProjectId,versionId:s.selectedVersionId,jobId:"projection-job-"+index};
}

for (const cell of ["triangle","quad"]) {
  test("Workbench Lese: prepare, confirm and independently observe both field transfers on "+cell,
    {skip:!root,timeout:90000},async()=>{
      await usingWorkbench(async(page,library)=>{
        const solver=await installProjectionSolver(page);
        await openWorkbench(page);
        await invoke(page,"nav/setStudyKind",{studyKind:"electrostatic_plane_"+cell+"_2d"});
        await invoke(page,"model/saveAs");
        for (const [i,kind] of ["heat","thermal"].entries()) {
          await invoke(page,"job/run");
          const to=kind+"_plane_"+cell+"_2d";
          const grant=await grantFor(page,i+1,to);
          const saved=structuredClone(library.models);
          await assert.rejects(projectField(page,root,{...grant,jobId:"not-current"}),/source_changed/);
          await projectField(page,root,grant,async()=>{
            const before=await state(page);
            assert.equal(before.studyKind,grant.from);
            assert.equal(before.selectedVersionId,grant.versionId);
            assert.ok(before.hasResult);
          });
          const after=await state(page);
          assert.equal(after.selectedProjectId,grant.projectId);
          assert.equal(after.studyKind,to);
          assert.equal(after.selectedModelId,null);
          assert.equal(after.selectedVersionId,null);
          assert.equal(after.hasResult,false);
          assert.deepEqual(library.models,saved);
          assert.equal(solver.submissions.length,i+1);
          await invoke(page,"model/save");
        }
        await invoke(page,"job/run");
        assert.equal(library.models.length,3);
        assert.deepEqual(solver.submissions.map(x=>x.kind),
          ["electrostatic","heat","thermal"].map(p=>p+"_plane_"+cell+"_2d"));
      });
    });
}

test("Workbench Lese: another solve between preparation and confirmation revokes the old job grant",
  {skip:!root,timeout:75000},async()=>{
    await usingWorkbench(async(page,library)=>{
      const solver=await installProjectionSolver(page);
      await openWorkbench(page);
      await invoke(page,"nav/setStudyKind",{studyKind:"heat_plane_quad_2d"});
      await invoke(page,"model/saveAs");
      await invoke(page,"job/run");
      const to="thermal_plane_quad_2d";
      const grant=await grantFor(page,1,to);
      await assert.rejects(projectField(page,root,grant,()=>invoke(page,"job/run")),/projection:expired/);
      assert.equal((await state(page)).studyKind,grant.from);
      await projectField(page,root,await grantFor(page,2,to));
      assert.equal(solver.submissions.length,2);
      assert.equal(library.models.length,1);
    });
  });
