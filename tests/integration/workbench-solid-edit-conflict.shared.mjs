import assert from "node:assert/strict";
import { openWorkbench, invoke, usingWorkbench } from "./workbench-ui-project-fixture.shared.mjs";
import { runPanelLese } from "./workbench-panel-leselang.shared.mjs";

export async function verifySolidEditConflict() {
  await usingWorkbench(async page=>{
    await openWorkbench(page);
    let posts=0;
    await page.route("**/api/v1/workflows/graph/jobs",route=>{
      posts++;return route.fulfill({status:503,json:{error:"unexpected study submission"}});
    });
    const side="x_max", root=process.env.KYUUBIKI_LESELANG_ROOT;
    const inspect=async()=>(await invoke(page,"model/inspectSolidFace",{side})).solid;
    const load=(faceToken,n)=>invoke(page,"model/setSolidFace",{side,faceToken,total_force_n:[n,0,0]});
    const {solid:committed}=await load((await inspect()).faceToken,12);
    const observed={side,faceToken:committed.faceToken};
    const grant=await page.evaluateHandle(()=>window.__kyuubikiSolidCheckLeseControls({
      side:"x_max",force:[350,0,0],support:"clamp_x_min"}));
    const openEditor=async()=>{
      await page.evaluate(()=>window.__kyuubikiPwdt.openSidebar("model"));
      await page.evaluate(()=>window.__kyuubikiPwdt.openTabs({modelTab:"tools",modelToolsPage:"generate"}));
      const card=page.locator("[data-solid-face-card]");
      if (await card.getAttribute("open")===null) await card.locator(":scope > summary").click();
      return card;
    };
    try {
      assert.equal(await grant.evaluate(c=>c.study_support.read().enabled),true);
      const card=await openEditor(), fx=card.getByRole("spinbutton").first();
      await fx.fill("37");
      assert.equal(await card.getByRole("button",{name:"Submit solid workflow"}).isDisabled(),true);
      const dirty=await inspect();
      assert.deepEqual(dirty.total_force_n,[12,0,0]);assert.equal(dirty.draftConflict,true);
      // A token obtained during editing is no more authoritative than the one observed before it.
      const stamp={side,faceToken:dirty.faceToken};
      for (const [action,payload] of [
        ["model/setSolidFace",{...observed,total_force_n:[350,0,0]}],
        ["model/setSolidSupport",{...stamp,support:"clamp_x_min"}],
        ["model/prepareSolidFaceWorkflow",stamp],["model/prepareSolidModelingJobs",stamp],
        ["model/checkSolidMeshes",stamp],["model/startSolidStudy",stamp],["model/runSolidModeling",{...stamp,mode:"quiet"}],
      ]) await assert.rejects(invoke(page,action,payload),/draft_conflict/);
      assert.equal(await grant.evaluate(c=>c.study_support.read().enabled),false);
      await assert.rejects(grant.evaluate(c=>c.study_support.click({commit:f=>f()})),/draft_conflict/);
      if (root) {
        const result=await runPanelLese(page,root,"check-solid-study.lese",null,undefined,grant);
        assert.equal(result.clicks,0);assert.equal(JSON.parse(result.value).status,"draft_conflict");
      }
      await page.evaluate(()=>window.__kyuubikiPwdt.openSidebar("library"));
      await openEditor();
      assert.equal(await fx.inputValue(),"37");
      await card.getByRole("button",{name:"Discard edit"}).click();
      assert.equal(await fx.inputValue(),"12");
      assert.equal(await grant.evaluate(c=>c.study_support.read().enabled),false);
      await assert.rejects(load(observed.faceToken,350),/stale/);
      const afterDiscard=await inspect();
      assert.equal(afterDiscard.draftConflict,false);
      assert.equal((await invoke(page,"model/prepareSolidModelingJobs",{side,faceToken:afterDiscard.faceToken})).plan.jobs.length,3);
      await fx.fill("37");
      await card.getByRole("button",{name:"Apply force",exact:true}).click();
      const accepted=await inspect();
      assert.equal(accepted.draftConflict,false);assert.deepEqual(accepted.total_force_n,[37,0,0]);
      await assert.rejects(load(afterDiscard.faceToken,350),/stale/);
      if (root) {
        const result=await runPanelLese(page,root,"set-solid-face.lese",{side,force:[350,0,0]});
        assert.equal(result.clicks,1);
      } else await load(accepted.faceToken,350);
      assert.deepEqual((await inspect()).total_force_n,[350,0,0]);
      assert.equal(posts,0);
    } finally { await grant.dispose(); }
  });
}
