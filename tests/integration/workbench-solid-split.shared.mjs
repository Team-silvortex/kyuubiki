import assert from "node:assert/strict";
import { invoke } from "./workbench-ui-project-fixture.shared.mjs";

const diff=(p,o)=>[p.x-o.x,p.y-o.y,p.z-o.z];
function volume6(a,b,c,d) {
  const [u,v,w]=[b,c,d].map(p=>diff(p,a));
  return u[0]*(v[1]*w[2]-v[2]*w[1])-u[1]*(v[0]*w[2]-v[2]*w[0])+u[2]*(v[0]*w[1]-v[1]*w[0]);
}
const vertices=(mesh,e)=>[e.node_a,e.node_b,e.node_c,e.node_d].map(i=>mesh.nodes[i]);

// Convex tets with positive orientation; all fixture coordinates are exactly dyadic.
function crossesParentFaces(parent,child) {
  const cells=parent.elements.map(e=>vertices(parent,e));
  return child.elements.some(e=>{
    const points=vertices(child,e);
    return !cells.some(([a,b,c,d])=>points.every(p=>
      volume6(p,b,c,d)>=0 && volume6(a,p,c,d)>=0 && volume6(a,b,p,d)>=0 && volume6(a,b,c,p)>=0));
  });
}

// Six equal positive-volume tetrahedra per cell, no open interior triangles.
function checkTopology({nodes,elements},[nx,ny,nz]) {
  assert.equal(nodes.length,(nx+1)*(ny+1)*(nz+1));
  assert.equal(elements.length,6*nx*ny*nz);
  for (const [axis,length,count] of [["x",2,nx],["y",1,ny],["z",0.5,nz]]) {
    const levels=[...new Set(nodes.map(n=>n[axis]))].sort((a,b)=>a-b);
    assert.deepEqual(levels,Array.from({length:count+1},(_,i)=>i*length/count),axis+" subdivisions");
  }
  const facets=new Map();
  for (const e of elements) {
    const ids=[e.node_a,e.node_b,e.node_c,e.node_d];
    const [a,b,c,d]=ids.map(i=>nodes[i]);
    assert.equal(volume6(a,b,c,d),1/(nx*ny*nz)); // The reference box has unit volume.
    for (let i=0;i<4;i++) {
      const key=ids.filter((_,j)=>j!==i).sort((a,b)=>a-b).join(",");
      facets.set(key,(facets.get(key)??0)+1);
    }
  }
  for (const [key,count] of facets) {
    const tri=key.split(",").map(k=>nodes[k]);
    const boundary=[["x",2],["y",1],["z",0.5]].some(([axis,end])=>
      [0,end].some(value=>tri.every(n=>n[axis]===value)));
    assert.equal(count,boundary?1:2,"facet "+key);
  }
}

export async function prepareSplitCases(page,grant,references) {
  const prepare=(tetSplit,grid=[8,2,2])=>invoke(page,"model/prepareSolidFaceWorkflow",{...grant,grid,tetSplit});
  for (const invalid of ["other",null]) await assert.rejects(prepare(invalid),/tetrahedral split/);
  await assert.rejects(prepare("symmetric_y",[8,1,2]),/even number of width divisions/);
  async function checked(split,grid,reference) {
    const base=reference.input_artifacts.seed;
    const {graph,input_artifacts}=await prepare(split,grid);
    assert.deepEqual(graph,reference.graph);
    const mesh=input_artifacts.seed;
    assert.deepEqual(mesh.nodes,base.nodes);
    const materials=m=>m.elements.map(({id,youngs_modulus,poisson_ratio})=>[id,youngs_modulus,poisson_ratio]);
    assert.deepEqual(materials(mesh),materials(base));
    assert.notDeepEqual(mesh.elements,base.elements);
    checkTopology(mesh,grid);
    return {graph,input_artifacts};
  }
  const symmetric_y=[];
  for (const [i,nx] of [2,4,8].entries()) {
    const grid=[nx,2,2], ref=references[i];
    checkTopology(ref.input_artifacts.seed,grid);
    symmetric_y.push(await checked("symmetric_y",grid,ref));
  }
  for (const grid of [[4,4,2],[4,2,4]]) {
    const ref=await prepare("reference",grid);
    symmetric_y.push(await checked("symmetric_y",grid,ref));
  }
  const parent=symmetric_y[1].input_artifacts.seed;
  assert.equal(crossesParentFaces(parent,parent),false);
  for (const branch of symmetric_y.slice(2))
    assert.ok(crossesParentFaces(parent,branch.input_artifacts.seed),"these single-axis splits are not nested");
  for (const grid of [[8,2,4],[8,4,4]]) {
    symmetric_y.push(await checked("symmetric_y",grid,await prepare("reference",grid)));
  }
  return {symmetric_y,mirror_y:await checked("mirror_y",[8,2,2],references[2])};
}

export function checkSymmetricAxes(base,x,transverse) {
  assert.deepEqual([base.grid,x.grid,...transverse.map(r=>r.grid)],[[4,2,2],[8,2,2],[4,4,2],[4,2,4]]);
  const [y,z]=transverse;
  assert.deepEqual(y.peak_sites_m,[[2,0.5,0]]);
  assert.deepEqual(z.peak_sites_m,[[2,0,0],[2,1,0]]);
  for (const metric of ["B_nm","bottom_mid_nm","center_norm_nm"]) {
    const [dx,dy,dz]=[x,y,z].map(r=>(r[metric]-base[metric])/base[metric]);
    assert.ok(dx>dz && dz>0.02 && dy<0 && Math.abs(dy)<0.02,metric+" sensitivity vs 4x2x2");
  }
  // No energy monotonicity assumption for nonnested tets. This is the measured fixture ordering.
  assert.ok(x.energy_uJ>y.energy_uJ && y.energy_uJ>base.energy_uJ && base.energy_uJ>z.energy_uJ);
}

export function checkLengthThickness(base,x,z,jointRows) {
  assert.deepEqual([base,x,z,...jointRows].map(r=>r.grid),[[4,2,2],[8,2,2],[4,2,4],[8,2,4]]);
  const [joint]=jointRows;
  assert.deepEqual(joint.peak_sites_m,[[2,0.5,0]]);
  const changes={};
  for (const key of ["B_nm","bottom_mid_nm","center_norm_nm","center_uz_nm","energy_uJ"]) {
    const [b,l,t,j]=[base,x,z,joint].map(row=>row[key]);
    const fromX=j/l-1, fromZ=j/t-1, interaction=j-l-t+b;
    changes[key]={vs_x_pct:100*fromX,vs_z_pct:100*fromZ,mixed_difference:interaction};
    assert.ok([b,l,t,j].every(v=>Number.isFinite(v) && (key==="center_uz_nm" ? v<0 : v>0)));
    assert.ok(fromZ>0.02 && interaction/b>0,"combined refinement must exceed the additive estimate in magnitude: "+key);
    assert.ok(key==="energy_uJ" ? fromX>0 && fromX<0.02 : fromX>0.02,"conditional thickness change: "+key);
  }
  return changes;
}

// Observed trend for this load case, not a general FEM convergence rule.
export function checkSymmetricLength(rows) {
  assert.deepEqual(rows.map(r=>r.grid),[[2,2,2],[4,2,2],[8,2,2]]);
  const corners=[[2,0,0],[2,1,0]], midpoint=[[2,0.5,0]];
  assert.deepEqual(rows.map(r=>r.peak_sites_m),[corners,corners,midpoint]);
  for (const row of rows) {
    assert.ok(Math.abs(row.center_uy_nm)<1e-9*row.peak_nm);
    assert.ok(Math.abs(row.B_nm-row.opposite_nm)<1e-9*row.peak_nm);
  }
  for (const key of ["B_nm","bottom_mid_nm","center_norm_nm","energy_uJ"]) {
    const [a,b,c]=rows.map(row=>row[key]);
    assert.ok(c>b && b>a && c-b<b-a,"expected a narrowing increment for "+key);
    const lastChange=(c-b)/b;
    assert.ok(key==="energy_uJ" ? lastChange<0.02 : lastChange>0.02,
      "the 2% inter-grid screen should distinguish energy from local displacement: "+key);
  }
}
