// Tiny independent linear reference for the exported 3D truss studies.
// Use the report's SI columns, not the solver's internal element objects.
import assert from "node:assert/strict";

const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
const cross=(a,b)=>a.map((_,i)=>a[(i+1)%3]*b[(i+2)%3]-a[(i+2)%3]*b[(i+1)%3]);
const sum=(a,b)=>a.map((v,i)=>v+b[i]);
function near(a,b,abs=1e-13) {
  assert.ok(Number.isFinite(a) && Number.isFinite(b) &&
    Math.abs(a-b)<=abs+1e-8*Math.max(Math.abs(a),Math.abs(b)),a+" != "+b);
}

// Factor the free block directly. Do not regularize a mechanism or replace
// a singular result with a least-squares answer.
function solve(matrix,force) {
  const l=matrix.map(row=>row.map(()=>0));
  const x=force.slice();
  for(let i=0;i<x.length;i++) {
    for(let j=0;j<=i;j++) {
      const v=matrix[i][j]-dot(l[i],l[j]);
      if(i===j) assert.ok(v>0,"unrestrained truss");
      l[i][j]=i===j ? Math.sqrt(v) : v/l[j][j];
    }
    for(let j=0;j<i;j++) x[i]-=l[i][j]*x[j];
    x[i]/=l[i][i];
  }
  for(let i=x.length-1;i>=0;i--) {
    for(let j=i+1;j<x.length;j++) x[i]-=l[j][i]*x[j];
    x[i]/=l[i][i];
  }
  return x;
}

export function checkSpatialTrial({input,readings,metrics},result) {
  assert.equal(input.tool,"solve_truss_3d");
  const {nodes,members}=input;
  assert.ok(nodes.length>2 && nodes.length<=128);
  assert.equal(readings.length,nodes.length);
  assert.equal(result.nodes.length,nodes.length);
  assert.equal(result.elements.length,members.length);
  nodes.forEach((node,i)=>{
    assert.equal(node.length,9);
    assert.ok(node.slice(3,6).every(v=>typeof v==="boolean"));
    assert.ok([...node.slice(0,3),...node.slice(6)].every(Number.isFinite));
    const {index,x,y,z,ux,uy,uz}=result.nodes[i];
    assert.equal(index,i);
    assert.deepEqual([x,y,z],node.slice(0,3));
    assert.deepEqual([ux,uy,uz],readings[i]);
  });
  const forces=nodes.flatMap(n=>n.slice(6,9));
  const fixed=nodes.flatMap(n=>n.slice(3,6));
  const free=fixed.flatMap((v,i)=>v?[]:[i]);
  assert.ok(free.length>0);
  const K=forces.map(()=>forces.map(()=>0));
  let volumeMm3=0;
  const bars=members.map(([i,j,A,E])=>{
    assert.ok([i,j].every(v=>Number.isSafeInteger(v) && v>=0 && v<nodes.length));
    const d=nodes[j].slice(0,3).map((v,k)=>v-nodes[i][k]);
    const L=Math.hypot(...d);
    assert.ok(L>0 && E>0 && A>0);
    const direction=d.map(v=>v/L);
    const shape=[...direction.map(v=>-v),...direction];
    const dofs=[i,j].flatMap(p=>[3*p,3*p+1,3*p+2]);
    for(const [a,r] of dofs.entries()) for(const [b,c] of dofs.entries())
      K[r][c]+=(A*E/L)*shape[a]*shape[b];
    volumeMm3+=A*L*1e9;
    return {shape,dofs,L,A,E};
  });
  const u=solve(free.map(i=>free.map(j=>K[i][j])),free.map(i=>forces[i]));
  const full=forces.map(()=>0);
  free.forEach((degree,i)=>{full[degree]=u[i];});
  const table=readings.flat();
  assert.equal(table.length,full.length);
  full.forEach((value,i)=>near(value,table[i]));
  const maxDispMm=1000*Math.max(...nodes.map((_,i)=>Math.hypot(...full.slice(3*i,3*i+3))));
  near(maxDispMm,1000*metrics.max_displacement);
  let maxStressMPa=0,energyJ=0,maxDensity=0;
  bars.forEach(({shape,dofs,L,A,E},i)=>{
    const extension=dot(shape,dofs.map(k=>full[k]));
    const stress=E*extension/L;
    maxStressMPa=Math.max(maxStressMPa,Math.abs(stress)*1e-6);
    energyJ+=0.5*stress*A*extension;
    const element=result.elements[i],density=0.5*stress*extension/L;
    maxDensity=Math.max(maxDensity,density);
    assert.deepEqual([element.index,element.node_i,element.node_j],[i,...members[i].slice(0,2)]);
    near(L,element.length);
    near(extension/L,element.strain);
    near(density,element.strain_energy_density);
    near(stress,element.stress,1e-4);
    near(stress*A,element.axial_force,1e-8);
  });
  near(maxDensity,result.max_strain_energy_density);
  near(maxStressMPa,metrics.max_stress*1e-6,1e-10);
  near(energyJ,0.5*dot(forces,full));
  near(energyJ,result.total_strain_energy);

  const residual=K.map((row,i)=>dot(row,table)-forces[i]);
  const freeResidualN=Math.max(...free.map(k=>Math.abs(residual[k])));
  near(freeResidualN,0,1e-7);
  let reactionsN=[0,0,0],netN=[0,0,0],moment=[0,0,0];
  nodes.forEach((n,i)=>{
    const r=[0,1,2].map(k=>fixed[3*i+k]?residual[3*i+k]:0);
    const f=sum(r,n.slice(6));
    reactionsN=sum(reactionsN,r);
    netN=sum(netN,f);
    moment=sum(moment,cross(n.slice(0,3),f));
  });
  const residualN=Math.hypot(...netN),residualNm=Math.hypot(...moment);
  near(residualN,0,1e-7);
  near(residualNm,0,1e-7);
  return {volumeMm3,maxDispMm,maxStressMPa,energyJ,reactionsN,freeResidualN,residualN,residualNm};
}

// Closed form from the design brief (mm, N, MPa), not the submitted mesh.
// At the loaded joint the horizontal member is in tension and the diagonal
// in compression. Castigliano gives the signed vertical displacement.
export function checkOpticalSolution([h,a,b],P,result) {
  const L=320,E=69000,d=Math.hypot(L,h);
  const ux=P*L**2/(E*a*h),uy=-P*(L**3/a+d**3/b)/(E*h**2);
  const forces=[P*L/h,-P*d/h],stresses=[forces[0]/a,forces[1]/b];
  const maxDispMm=Math.hypot(ux,uy),maxStressMPa=Math.max(...stresses.map(Math.abs));
  const energyJ=-P*uy/2000;
  const tip=result.nodes.find(n=>n.id==="n2");
  assert.equal(result.input.nodes.find(n=>n.id==="n2").load_y,-P);
  assert.equal(tip.uz,0);
  const errorMm=Math.abs(result.max_displacement*1000-maxDispMm);
  assert.ok(errorMm<1e-10,"tip displacement error: "+errorMm+" mm");
  for (const [actual,target] of [[tip.ux*1000,ux],[tip.uy*1000,uy],[result.total_strain_energy,energyJ],
    [result.max_stress*1e-6,maxStressMPa],...result.elements.flatMap((e,i)=>
      [[e.axial_force,forces[i]],[e.stress*1e-6,stresses[i]]])]) {
    assert.ok(Math.abs(actual-target)<=1e-10*Math.abs(target),actual+" != "+target);
  }
  return {maxDispMm,maxStressMPa,energyJ,volumeMm3:a*L+b*d,errorMm};
}
