import assert from "node:assert/strict";
import { usingWorkbench, openWorkbench, invoke } from "./workbench-ui-project-fixture.shared.mjs";
import { runPanelLese } from "./workbench-panel-leselang.shared.mjs";

const faces=[["x_min",[0,-350,0]],["x_max",[0,350,0]],["y_min",[-700,0,0]],["y_max",[700,0,0]]]
  .map(([side,total_force_n])=>({side,total_force_n}));

function fixture(seed, half) {
  const corner=n=>[0,2].includes(n.x) && [0,1].includes(n.y) && [0,0.5].includes(n.z);
  return {input:{...seed,nodes:seed.nodes.map(n=>({...n,
    load_x:corner(n)?(n.y?175:-175):0,load_y:corner(n)?(n.x?87.5:-87.5):0}))},
    total_strain_energy:9.1e-6,max_displacement:2.6e-8,
    nodes:seed.nodes.map(n=>({...n,ux:2.6e-8*n.y,uy:0,uz:0,displacement_magnitude:2.6e-8*n.y,
      reaction_x:0,reaction_y:0,reaction_z:0})),
    elements:seed.elements.map(e=>({...e,stress_x:0,stress_y:0,stress_z:0,shear_xy:700,shear_yz:0,shear_zx:0,
      strain_x:0,strain_y:0,strain_z:0,gamma_xy:half?1.3e-8:2.6e-8,gamma_yz:0,gamma_zx:0}))};
}

export async function checkSolidShear(t,runPython) {
  await usingWorkbench(async page=>{
    await openWorkbench(page);
    const port=process.env.KYUUBIKI_SOLID_WORKFLOW_HTTP_PORT;
    if (port) assert.ok(/^\d+$/.test(port) && +port>0 && +port<65536);
    const api="http://127.0.0.1:"+port+"/api/v1", seeds=new Map();
    let half=false,calls=0;
    await page.route("**/api/v1/workflows/graph/jobs",async route=>{
      const body=route.request().postDataJSON(),seed=body.input_artifacts.seed;
      assert.equal(seed.nodes.length,[8,27,125][calls++%3]);
      assert.deepEqual(body.graph.nodes.find(n=>n.id==="faces").config.faces,faces);
      assert.ok(seed.elements.every(e=>e.youngs_modulus===70e9 && e.poisson_ratio===0.3));
      let json={job:{job_id:"shear-"+calls,status:"queued"}},status=200;
      if (port && !half) {
        const r=await fetch(api+"/workflows/graph/jobs",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});
        json=await r.json();status=r.status;
      }
      seeds.set(json.job?.job_id,seed);await route.fulfill({status,json});
    });
    await page.route("**/api/v1/jobs/*",async route=>{
      const id=route.request().url().split("/").pop(),seed=seeds.get(id);
      if (!seed) return route.fallback();
      if (port && !half) {
        const r=await fetch(api+"/jobs/"+encodeURIComponent(id));return route.fulfill({status:r.status,json:await r.json()});
      }
      await route.fulfill({json:{job:{job_id:id,status:"completed"},result:{artifacts:{"output.result":fixture(seed,half)}}}});
    });
    const inspect=async()=>(await invoke(page,"model/inspectSolidFace",{side:"x_max"})).solid;
    await invoke(page,"model/setSolidFace",{side:"x_max",faceToken:(await inspect()).faceToken,total_force_n:[1,2,3]});
    const before=await inspect();
    const wasm=process.env.KYUUBIKI_PANEL_WASM_PYTHON==="1";
    if (wasm) await runPython(page,"check-solid-shear-reference.py","verified-solid-shear:");
    await page.evaluate(()=>window.__kyuubikiPwdt.openSidebar("model"));
    await page.evaluate(()=>window.__kyuubikiPwdt.openTabs({modelTab:"tools",modelToolsPage:"generate"}));
    const card=page.locator("[data-solid-face-card]");
    for (const details of [card,card.locator("[data-solid-reference-controls]")])
      if (await details.getAttribute("open")===null) await details.locator(":scope > summary").click();
    const button=card.getByRole("button",{name:"Verify pure shear (3 jobs)"});
    if (!wasm) await button.click();
    await card.locator('[data-solid-check="verified"][data-solid-reference="pure_shear_xy"]').waitFor();
    const {check}=await invoke(page,"model/inspectSolidMeshes");
    assert.deepEqual(check.rows.map(r=>r.nodes),[8,27,125]);
    assert.ok(check.rows.every(r=>r.shear.passed && Math.abs(r.probe.u[0]-13e-9)<2.6e-16));
    if (port) t.diagnostic(JSON.stringify(check.rows.map(r=>({nodes:r.nodes,center:r.probe.u,...r.shear}))));
    if (process.env.KYUUBIKI_LESELANG_ROOT) {
      const report=await runPanelLese(page,process.env.KYUUBIKI_LESELANG_ROOT,"inspect-solid-meshes.lese",{side:"x_max"});
      assert.equal(report.clicks,0);assert.deepEqual(JSON.parse(report.value),check);
    }
    half=true;await button.click();await card.locator('[data-solid-check="outside_tolerance"]').waitFor();
    const {check:bad}=await invoke(page,"model/inspectSolidMeshes");
    assert.ok(bad.rows.length===3 && bad.rows.every(r=>!r.shear.passed && r.shear.strainError>1.29e-8 && r.shear.stressErrorPa===0));
    assert.deepEqual(await inspect(),before);assert.equal(calls,6);
  });
}
