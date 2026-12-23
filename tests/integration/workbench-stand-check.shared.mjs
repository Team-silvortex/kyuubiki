// Independent oracle: eliminate the grounded feet analytically and invert the
// remaining 3x3 system in N/mm using cofactors. No GUI/solver utility imports.
import assert from "node:assert/strict";
const dot=(v,w)=>v.reduce((s,x,i)=>s+x*w[i],0);
const cross=([a,b,c],[x,y,z])=>[b*z-c*y,c*x-a*z,a*y-b*x];
const largest=(cases,key)=>Math.max(...cases.map(r=>r[key]));

export function solveStand(b,areas) {
  const x=b.widthMm/2, y=b.depthMm/2, h=b.heightMm;
  const L=Math.sqrt(x*x+y*y+h*h);
  const unit=[[x,y,h],[-x,y,h],[-x,-y,h],[x,-y,h]].map(row=>row.map(v=>v/L));
  const k=[0,1,2].map(i=>[0,1,2].map(j=>unit.reduce((s,n,p)=>s+n[i]*n[j]*areas[p],0)*b.modulusGPa*1000/L));
  const cof=[cross(k[1],k[2]),cross(k[2],k[0]),cross(k[0],k[1])];
  const determinant=dot(k[0],cof[0]);
  assert.ok(determinant>0 && Number.isFinite(determinant));
  const cases=b.loadsN.map(load=>{
    const u=cof.map(row=>dot(row,load)/determinant);
    const stress=unit.map((axis,i)=>areas[i]===0?null:dot(axis,u)*b.modulusGPa*1000/L);
    return {u,stress,maxMm:Math.sqrt(dot(u,u)),peakMPa:Math.max(...stress.map(s=>Math.abs(s??0))),
      energyJ:dot(u,load)/2000};
  });
  const maxMm=largest(cases,"maxMm"),peakMPa=largest(cases,"peakMPa");
  return {areas,volumeCm3:L*areas.reduce((s,n)=>s+n,0)/1000,cases,maxMm,peakMPa,
    passes:maxMm<=b.limitMm && peakMPa<=b.limitMPa};
}

export function enumerateStands(b) {
  const stock=[0,...b.stockMm2];
  assert.ok(stock.length<=13);
  let candidates=0,feasible=0,min=Infinity,best=[];
  for(const a of stock) for (const c of stock) for (const d of stock) for (const e of stock) {
    const v=[a,c,d,e];
    if (v.filter(Boolean).length<3) continue;
    candidates++;
    const result=solveStand(b,v);
    if (!result.passes) continue;
    feasible++;
    if (result.volumeCm3<min) {
      best=[];
      min=result.volumeCm3;
    }
    if (result.volumeCm3===min) best.push(result);
  }
  return {candidates,feasible,best};
}

export function verifyStand(evidence,bundle) {
  const {brief:b,results}=evidence;
  assert.ok(evidence.complete);
  assert.deepEqual(results.brief,b);
  assert.equal(results.trials.length,b.designs);
  const errors={mm:0,MPa:0,J:0};
  function near(unit,actual,reference) {
    const error=Math.abs(actual-reference);
    assert.ok(Number.isFinite(actual) && error<=1e-11*Math.abs(reference)+(unit==="J"?1e-15:1e-11),unit+" mismatch");
    errors[unit]=Math.max(errors[unit],error);
  }
  const check=[];
  const axes=["x","y","z"];
  for (const [i,trial] of results.trials.entries()) {
    const a=trial.areas;
    assert.ok(a.length===4 && a.filter(Boolean).length>=3 && a.every(n=>n===0 || b.stockMm2.includes(n)));
    assert.ok(!check.some(r=>String(r.areas)===String(a)));
    const solved=solveStand(b,a);
    assert.equal(solved.passes,results.designs[i].passes);
    assert.ok(Math.abs(solved.volumeCm3-results.designs[i].volumeCm3)<1e-10);
    assert.equal(trial.proofs.length,b.loadsN.length);
    for (const [j,proof] of trial.proofs.entries()) {
      const c=solved.cases[j];
      const result=bundle.results.find(r=>r.job_id===proof.jobId).result;
      const version=bundle.model_versions.find(v=>v.version_id===proof.versionId);
      assert.equal(version.version_number,1+j+b.loadsN.length*i);
      assert.equal(version.kind,"truss_3d");
      assert.equal(version.model_id,proof.modelId);
      assert.equal(version.project_id,proof.projectId);
      const {nodes,elements}=version.payload;
      assert.deepEqual(result.input.nodes,nodes);
      assert.deepEqual(result.input.elements,elements);
      assert.equal(nodes.length,a.filter(Boolean).length+1);
      assert.equal(elements.length,nodes.length-1);
      assert.equal(nodes[0].id,"T");
      const feet=[[-1,-1],[1,-1],[1,1],[-1,1]];
      let k=0;
      for(const [p,area] of a.entries()) if (area!==0) {
        const n=nodes[k+1],el=elements[k],out=result.elements[k];
        assert.equal(n.id,"P"+p);
        assert.deepEqual([n.x,n.y,n.z],[feet[p][0]*b.widthMm/2000,feet[p][1]*b.depthMm/2000,0]);
        assert.deepEqual([el.node_i,el.node_j,el.area,el.youngs_modulus],[k+1,0,area/1e6,b.modulusGPa*1e9]);
        assert.equal(out.id,el.id);
        near("MPa",out.stress/1e6,c.stress[p]);
        near("MPa",proof.stressesMPa[k],c.stress[p]);
        k++;
      }
      assert.deepEqual([nodes[0].x,nodes[0].y,nodes[0].z],[0,0,b.heightMm/1000]);
      for(const [p,n] of nodes.entries()) for(const [m,axis] of axes.entries()) {
        assert.equal(n["fix_"+axis],p!==0);
        assert.equal(n["load_"+axis],p===0?b.loadsN[j][m]:0);
        near("mm",result.nodes[p]["u"+axis]*1000,p===0?c.u[m]:0);
      }
      for (const [unit,key,v] of [["mm","maxMm",result.max_displacement*1000],
        ["MPa","peakMPa",result.max_stress/1e6],["J","energyJ",result.total_strain_energy]]) {
        near(unit,v,c[key]);
        near(unit,proof[key],c[key]);
      }
    }
    check.push({...solved,index:i+1});
  }
  const winner=check.filter(s=>s.passes).sort((a,b)=>a.volumeCm3-b.volumeCm3)[0];
  assert.equal(results.best,winner?.index??null);
  const oracle=enumerateStands(b);
  const overheadPercent=winner ? (winner.volumeCm3/oracle.best[0].volumeCm3-1)*100:null;
  return {errors,check,winner:winner?.index??null,oracle,overheadPercent};
}
