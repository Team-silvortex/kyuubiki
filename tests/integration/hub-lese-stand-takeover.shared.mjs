import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { projectReadback } from "./hub-lese-receipts.shared.mjs";
import { solveStand } from "./workbench-stand-check.shared.mjs";

export async function takeStand({hub,frame,film,n,manual,lateReply,snap}) {
  const fz=-240, original=-180;
  const action=key=>frame.locator('[data-workbench-research-action="'+key+'"]');
  const view=frame.locator('[data-editor-mode="manual"]');
  const state=()=>view.evaluate(()=>{
    const s=window.__kyuubikiGui.state();
    return {version:s.selectedVersionId,job:s.jobStatus,result:s.hasResult};
  });
  const waitState=async test=>{
    for (let i=0;i<100;i++) {
      const s=await state();
      if (test(s)) return s;
      await delay(100);
    }
    assert.fail("Manual editor did not reach expected state: "+JSON.stringify(await state()));
  };
  film?.show("Workbench","从第 "+n+" 版接手","在模型树中选中顶点 T。","接下来由测试程序模拟人操作。");
  await action("model").click({timeout:4500});
  await film?.hold(650);
  await frame.locator('.panel-tab[data-workbench-model-tab="tree"]').click({timeout:4500});
  await film?.hold(650);
  await frame.locator('[data-model-tree-node="0"]').click({timeout:4500});
  await frame.locator('[data-model-inspect="load"]').click({timeout:4500});
  const load=frame.locator('[data-model-node="T"] [data-model-field="load_z"]');
  assert.equal(Number(await load.inputValue({timeout:4500})),original);
  const before=await state();
  assert.ok(before.version && before.result);
  await film?.hold(1300);
  film?.show("Workbench","改变顶点的竖向力","原值 "+original+" N  →  "+fz+" N","不改支腿、材料和水平力。");
  await load.fill(String(fz));
  await waitState(s=>!s.result);
  film?.operator({from:original,to:fz});
  await snap("manual-draft");
  await film?.hold(1700);
  film?.show("Workbench","现在释放迟到的回复","检查载荷草稿和库中版本。","旧结果不能继续当作当前结果。");
  await lateReply();
  await delay(film?1900:650);
  assert.equal(await load.inputValue(),String(fz));
  assert.equal((await state()).result,false);
  assert.equal(await frame.locator("[data-live-job]").count(),0);
  assert.equal(await hub.locator("#mission-report").isHidden(),true);

  manual.resume=async({rows,get,project,expected})=>{
    const parent=rows.at(-1);
    assert.equal(parent.versionId,before.version);
    assert.equal(parent.version,n);
    const payload=structuredClone(parent.input);
    assert.equal(payload.nodes[0].id,"T");
    assert.equal(payload.nodes[0].load_z,original);
    payload.nodes[0].load_z=fz;
    const requests=[];
    let saved;
    manual.checkRequest=(req,pathname)=>{
      assert.equal(req.method(),"POST");
      const body=req.postDataJSON();
      if (!requests.length) {
        assert.equal(pathname,"/api/v1/models/"+parent.modelId+"/versions/after/"+parent.versionId);
        assert.deepEqual(body.payload.nodes,payload.nodes);
        assert.deepEqual(body.payload.elements,payload.elements);
      } else {
        assert.equal(requests.length,1);
        assert.ok(saved?.version);
        assert.equal(pathname,"/api/v1/fem/truss-3d/jobs");
        assert.equal(body.project_id,project);
        assert.equal(body.model_version_id,saved.version);
        assert.deepEqual(body.nodes,payload.nodes);
        assert.deepEqual(body.elements,payload.elements);
      }
      requests.push(pathname);
    };
    film?.show("Workbench","保存第五版","迟到回复没有覆盖手动输入。","保留原来的四次自动求解。");
    await action("save").click();
    const panel=frame.locator('[data-workbench-research="save"]');
    await panel.locator('[data-workbench-immersive-save="save"]').click();
    saved=await waitState(s=>s.version && s.version!==before.version);
    await film?.hold(1200);
    await panel.locator("input").press("Escape");
    await panel.waitFor({state:"detached"});
    film?.show("Workbench","单独求解新工况","手动提交一次，非自动续跑。","顶点载荷 [90, 75, "+fz+"] N");
    await action("run").click();
    const done=await waitState(s=>s.result && s.job==="completed");
    assert.equal(done.version,saved.version);
    await film?.hold(1100);
    await action("result").click();
    await frame.locator('[data-workbench-inspector-tab="result"]').waitFor({timeout:4000});
    await snap("manual-result");
    assert.equal(requests.length,2);
    const {jobs}=await get("jobs");
    assert.equal(jobs.length,n+1);
    const {rows:after}=await projectReadback(get,project,jobs,null,false,0);
    assert.deepEqual(after.slice(0,n),rows);
    const latest=after.at(-1);
    assert.equal(latest.version,n+1);
    assert.equal(latest.versionId,saved.version);
    for (const model of [latest.input,latest.result.input]) {
      assert.deepEqual(model.nodes,payload.nodes);
      assert.deepEqual(model.elements,payload.elements);
    }
    const loadN=[90,75,fz];
    const reference=solveStand({...expected,loadsN:[loadN]},[16,16,16,16]).cases[0];
    const {result}=latest;
    const actual={maxMm:result.max_displacement*1000,peakMPa:result.max_stress/1e6,energyJ:result.total_strain_energy};
    for (const [k,v] of Object.entries(actual)) assert.ok(Math.abs(v-reference[k])<1e-11,k+" differs");
    assert.notEqual(actual.peakMPa,parent.result.max_stress/1e6);
    assert.equal(await hub.locator("#mission-room").getAttribute("data-tone"),"stopped");
    assert.ok(await hub.locator("#mission-report").isHidden());
    await view.waitFor();
    film?.operator({from:original,to:fz,confirmed:true,
      oldStress:(parent.result.max_stress/1e6).toFixed(3),newStress:actual.peakMPa.toFixed(3)});
    film?.show("Workbench","第五版已独立回读","最大位移 "+actual.maxMm.toFixed(5)+" mm",
      "峰值应力 "+actual.peakMPa.toFixed(3)+" MPa");
    return {project,requests,unchangedJobs:rows.map(r=>r.jobId),parent,latest,loadN,reference,actual};
  };
}
