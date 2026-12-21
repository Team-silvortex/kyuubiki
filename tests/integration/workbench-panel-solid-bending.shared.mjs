import assert from "node:assert/strict";
import { usingWorkbench, openWorkbench, invoke } from "./workbench-ui-project-fixture.shared.mjs";
import { runPanelLese } from "./workbench-panel-leselang.shared.mjs";

export function bendingFixture(seed,level,badEnergy) {
  const ny=new Set(seed.nodes.map(p=>p.y)).size-1,nz=new Set(seed.nodes.map(p=>p.z)).size-1;
  const deflection=-(level+1)*1e-7; // Synthetic field for the offline UI test.
  const nodes=seed.nodes.map(p=>{
    let load_z=0;
    if (p.x===2) for (let j=0;j<ny;j++) for (let k=0;k<nz;k++) {
      const a=p.y*ny-j,b=2*p.z*nz-k;
      if ((a===0 || a===1) && (b===0 || b===1)) load_z-=350*(a===b?2:1)/(6*ny*nz);
    }
    return {...p,load_z};
  });
  return {input:{...seed,nodes},nodes:nodes.map(p=>({...p,ux:0,uy:0,uz:deflection*p.x/2,
    displacement_magnitude:-deflection*p.x/2,reaction_y:0,
    reaction_x:p.x===0 && p.y===0 ? (p.z===0?1400:p.z===0.5?-1400:0):0,
    reaction_z:p.x===0 && p.z===0 && (p.y===0 || p.y===1)?175:0})),
    elements:seed.elements,max_displacement:-deflection,total_strain_energy:-175*deflection*(badEnergy?2:1)};
}

export async function checkSolidBending(t,runPython,axes=false) {
  await usingWorkbench(async page=>{
    await openWorkbench(page);
    const port=process.env.KYUUBIKI_SOLID_WORKFLOW_HTTP_PORT;
    if (port) assert.ok(/^\d+$/.test(port) && +port>0 && +port<65536);
    const api="http://127.0.0.1:"+port+"/api/v1",jobs=new Map();
    let calls=0,bad=false;
    const grids=axes?[[2,2,2],[4,2,2],[2,2,4],[8,2,2],[2,2,8]]:[[1,1,1],[2,2,2],[4,4,4]];
    await page.route("**/api/v1/workflows/graph/jobs",async route=>{
      const body=route.request().postDataJSON(),seed=body.input_artifacts.seed,level=calls++%grids.length;
      assert.deepEqual(["x","y","z"].map(k=>new Set(seed.nodes.map(n=>n[k])).size-1),grids[level]);
      const [nx,ny,nz]=grids[level];
      assert.equal(seed.nodes.length,(nx+1)*(ny+1)*(nz+1));assert.equal(seed.elements.length,6*nx*ny*nz);
      assert.equal(new Set(seed.nodes.map(n=>n.id)).size,seed.nodes.length);
      assert.ok(seed.elements.every(e=>{
        const [o,p,q,r]=[e.node_a,e.node_b,e.node_c,e.node_d].map(i=>seed.nodes[i]);
        const vec=n=>[n.x-o.x,n.y-o.y,n.z-o.z], [[x,y,z],[a,b,c],[u,v,w]]=[p,q,r].map(vec);
        return x*(b*w-c*v)-y*(a*w-c*u)+z*(a*v-b*u)===1/(nx*ny*nz);
      }),"all box tetrahedra must retain the same positive signed volume");
      assert.deepEqual(body.graph.nodes.find(n=>n.id==="faces").config.faces,[{side:"x_max",total_force_n:[0,0,-350]}]);
      assert.ok(seed.nodes.every(n=>[n.fix_x,n.fix_y,n.fix_z].every(v=>v===(n.x===0))));
      let json={job:{job_id:"bend-"+calls,status:"queued"}},status=200;
      if (port && !bad) {
        const r=await fetch(api+"/workflows/graph/jobs",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});
        json=await r.json();status=r.status;
      }
      jobs.set(json.job?.job_id,{seed,level});await route.fulfill({status,json});
    });
    await page.route("**/api/v1/jobs/*",async route=>{
      const id=route.request().url().split("/").pop(),job=jobs.get(id);
      if (!job) return route.fallback();
      if (port && !bad) {
        const r=await fetch(api+"/jobs/"+encodeURIComponent(id));return route.fulfill({status:r.status,json:await r.json()});
      }
      const result=bendingFixture(job.seed,job.level,bad && (!axes || job.level===2));
      await route.fulfill({json:{job:{job_id:id,status:"completed"},result:{artifacts:{"output.result":result}}}});
    });
    const inspect=async()=>(await invoke(page,"model/inspectSolidFace",{side:"x_max"})).solid;
    await invoke(page,"model/setSolidFace",{side:"x_max",faceToken:(await inspect()).faceToken,total_force_n:[1,2,3]});
    const before=await inspect(), wasm=process.env.KYUUBIKI_PANEL_WASM_PYTHON==="1";
    if (wasm) await runPython(page,axes?"compare-solid-bending-axes.py":"check-solid-cantilever.py",axes?"compared-cantilever-axes:":"solid-cantilever:");
    await page.evaluate(()=>window.__kyuubikiPwdt.openSidebar("model"));
    await page.evaluate(()=>window.__kyuubikiPwdt.openTabs({modelTab:"tools",modelToolsPage:"generate"}));
    const card=page.locator("[data-solid-face-card]");
    for (const d of [card,card.locator("[data-solid-bending-controls]")])
      if (await d.getAttribute("open")===null) await d.locator(":scope > summary").click();
    // PWDT's interactive five-job diagnostic remains available independently of the background GUI.
    const run=async()=>axes?invoke(page,"model/checkSolidMeshes",{side:"x_max",faceToken:(await inspect()).faceToken,study:"cantilever_axes"}):
      card.getByRole("button",{name:"Check cantilever bending (3 jobs)"}).click();
    if (!wasm) await run();
    await card.locator(axes?'[data-solid-study="cantilever_axes"][data-solid-check="compared"]':'[data-solid-study="cantilever_bending"][data-solid-check="unstable"]').waitFor();
    const {check}=await invoke(page,"model/inspectSolidMeshes");
    assert.deepEqual(check.rows.map(r=>r.bending.tipMethod),axes?Array(5).fill("node"):["edge_midpoint","node","node"]);
    if (axes) {
      assert.deepEqual(check.rows.map(r=>r.grid),grids);
      for (const [i,parent] of [[1,0],[2,0],[3,1],[4,2]]) {
        const b=check.rows[i].bending,p=check.rows[parent].bending;
        assert.equal(b.tipChange,Math.abs((b.tipZM-p.tipZM)/b.tipZM));
        assert.equal(b.energyChange,Math.abs((b.energyJ-p.energyJ)/b.energyJ));
      }
      assert.ok(check.axisComparison.tip && check.axisComparison.energy);
    }
    assert.ok(check.rows.every(r=>r.bending.tipZM<0 && r.bending.energyJ>0 && r.bending.workResidual<1e-8));
    if (port) t.diagnostic(JSON.stringify(check.rows.map(r=>({nodes:r.nodes,...r.bending}))));
    if (process.env.KYUUBIKI_LESELANG_ROOT) {
      const report=await runPanelLese(page,process.env.KYUUBIKI_LESELANG_ROOT,"inspect-solid-meshes.lese",{side:"x_max"});
      assert.equal(report.clicks,0);assert.deepEqual(JSON.parse(report.value),check);
      if (axes) {
        assert.equal(report.value, JSON.stringify(check));
        if (port) assert.ok(report.parts >= 2, "live five-grid study must exercise the Lese part reader");
        t.diagnostic(`Lese solid meshes: ${Buffer.byteLength(report.value)} bytes, ${report.parts ?? 1} parts`);
      }
    }
    bad=true;if (axes) await assert.rejects(run(),/external work/);else await run();
    await card.locator('[data-solid-check="failed"]').waitFor();
    const {check:failed}=await invoke(page,"model/inspectSolidMeshes");
    assert.match(failed.error,/external work/);assert.equal(failed.rows.length,axes?2:0);
    assert.equal(failed.axisComparison,undefined);
    assert.deepEqual(await inspect(),before);assert.equal(calls,axes?8:4);
  });
}
