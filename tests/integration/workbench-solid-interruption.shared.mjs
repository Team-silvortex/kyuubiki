import assert from "node:assert/strict";
import {execFile} from "node:child_process";
import {mkdtemp,readFile,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {promisify} from "node:util";
import {invoke,openWorkbench,usingWorkbench} from "./workbench-ui-project-fixture.shared.mjs";
import {runPanelLese} from "./workbench-panel-leselang.shared.mjs";

export async function checkInterruptedStudy(t,body) {
  const dir=await mkdtemp(join(tmpdir(),"kyuubiki-interrupted-grid-"));
  try {
    const path=join(dir,"study.json");
    await writeFile(path,JSON.stringify(body));
    const {stdout}=await promisify(execFile)("cargo",["test","--locked","--offline","--manifest-path","workers/rust/Cargo.toml",
      "-p","kyuubiki-cli","--test","headless_live","tet10_interruption::middle_grid_process_loss","--","--exact","--ignored","--nocapture"],
      {cwd:fileURLToPath(new URL("../../",import.meta.url)),env:{...process.env,KYUUBIKI_TEST_TET10_STUDY:path},timeout:180_000});
    assert.match(stdout,/1 passed; 0 failed/);
    const [failed,completed,resumed]=JSON.parse(await readFile(join(dir,"receipts.json"),"utf8"));
    await usingWorkbench(async page=>{
      await openWorkbench(page);
      let posts=0,allowResume=false;
      await page.route("**/api/v1/workflows/graph/jobs",route=>{
        posts++;
        if (!allowResume) return route.abort();
        const request=route.request().postDataJSON();
        assert.deepEqual(request,{...body,resume_from_job_id:failed.job.job_id});
        return route.fulfill({status:202,json:{job:resumed.job}});
      });
      const reports=new Map([failed,completed,resumed].map(r=>[r.job.job_id,r]));
      await page.route("**/api/v1/jobs/*",route=>{
        const r=reports.get(route.request().url().split("/").pop());
        return r?route.fulfill({json:r}):route.fallback();
      });
      const read=async id=>(await invoke(page,"model/readSolidStudy",{runId:id})).study;
      const old=await read(failed.job.job_id);
      assert.equal(old.status,"failed");assert.equal(old.rows,undefined);assert.equal(old.resumableGrids,1);
      const face=async()=>(await invoke(page,"model/inspectSolidFace",{side:"x_max"})).solid;
      await invoke(page,"model/setSolidSupport",{side:"x_max",faceToken:(await face()).faceToken,support:"clamp_x_min"});
      await invoke(page,"model/setSolidFace",{side:"x_max",faceToken:(await face()).faceToken,total_force_n:[350,0,0]});
      await page.evaluate(()=>{window.__kyuubikiPwdt.openSidebar("model");window.__kyuubikiPwdt.openTabs({modelTab:"tools",modelToolsPage:"generate"});});
      const card=page.locator("[data-solid-face-card]"), panel=card.locator("[data-solid-background-study]");
      if (await card.getAttribute("open")===null) await card.locator(":scope > summary").click();
      if (process.env.KYUUBIKI_TEST_TET10_OTHER_AGENT) {
        const mismatch=JSON.parse(await readFile(join(dir,"build-mismatch.json"),"utf8"));
        mismatch.job.message="The replacement worker declined this job.";
        reports.set(mismatch.job.job_id,mismatch);
        const diagnostic=await read(mismatch.job.job_id);
        assert.equal(diagnostic.reasonCode,"solid_grid_resume_solver_build_mismatch");
        assert.equal(diagnostic.failedNode,"solid_2");
        const root=process.env.KYUUBIKI_LESELANG_ROOT;
        if (root) {
          const observed=await runPanelLese(page,root,"read-solid-study.lese",{runId:mismatch.job.job_id});
          assert.deepEqual(JSON.parse(observed.value),diagnostic);
        }
        await panel.getByLabel("Study ID").fill(mismatch.job.job_id);
        await panel.getByRole("button",{name:"Read study"}).click();
        const view=panel.locator('[data-solid-study-status="failed"]');
        await view.getByText(/Restore the original build/).waitFor();
        assert.equal(await panel.getByRole("row").count(),0);
        if (process.env.KYUUBIKI_SOLID_BUILD_MISMATCH_SCREENSHOT)
          await view.screenshot({path:process.env.KYUUBIKI_SOLID_BUILD_MISMATCH_SCREENSHOT});
        const legacy=structuredClone(mismatch);
        delete legacy.result.recovery.failure;
        legacy.job.message="Previous note: solid_grid_resume_solver_build_mismatch";
        reports.set(legacy.job.job_id,legacy);
        const generic=await read(legacy.job.job_id);
        assert.equal(generic.solverBuildMismatch,undefined);
        assert.equal(generic.reasonCode,undefined);
      }
      await panel.getByLabel("Study ID").fill(old.runId);
      await panel.getByRole("button",{name:"Read study"}).click();
      const failedView=panel.locator('[data-solid-study-status="failed"]');
      await failedView.getByText(/No convergence report/).waitFor();
      assert.equal(await panel.getByRole("row").count(),0);
      if (process.env.KYUUBIKI_SOLID_INTERRUPTION_SCREENSHOT)
        await failedView.screenshot({path:process.env.KYUUBIKI_SOLID_INTERRUPTION_SCREENSHOT});
      await failedView.getByText("Runtime details",{exact:true}).click();
      await failedView.getByText(/agent_process_lost/).waitFor();
      const fresh=await read(completed.job.job_id);
      assert.equal(fresh.elementOrder,"P2");
      assert.deepEqual(fresh.rows.map(r=>r.nodes),[27,125,729]);
      assert.equal(fresh.probeStatus,"unstable");
      assert.deepEqual(await read(old.runId),old);assert.equal(posts,0);
      allowResume=true;
      const root=process.env.KYUUBIKI_LESELANG_ROOT;
      if (root) {
        const controls=await page.evaluateHandle(source=>window.__kyuubikiSolidCheckLeseControls({
          side:"x_max",support:"clamp_x_min",force:[350,0,0],elementOrder:"P2",resumeFrom:source
        }),old.runId);
        try {
          const receipt=await runPanelLese(page,root,"check-solid-study.lese",null,undefined,controls);
          assert.equal(JSON.parse(receipt.value).runId,resumed.job.job_id);
        } finally {await controls.dispose();}
      } else {
        await failedView.getByRole("button",{name:/Resume Tet10/}).click();
        await panel.getByRole("cell",{name:"729",exact:true}).waitFor();
        assert.equal(await panel.getByLabel("Study ID").inputValue(),resumed.job.job_id);
      }
      assert.deepEqual((await read(resumed.job.job_id)).rows,fresh.rows);assert.equal(posts,1);
      t.diagnostic("Real Agent lost at middle grid node 64/125: resume dispatched only the two remaining grids. All fields match a fresh run; peaks: "+fresh.rows.map(r=>r.displacement.toExponential(5)).join(", ")+" m.");
    });
  } finally {await rm(dir,{recursive:true,force:true});}
}
