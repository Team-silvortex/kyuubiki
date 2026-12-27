// Synthetic three-support fixture shared by the GUI and native controller tests.
// Its reference comes from statics and axial extensions, not another solve.
import assert from "node:assert/strict";
import { trussReading } from "../../apps/frontend/src/lib/models/truss-study-proof.ts";

function near(v,w) {
  assert.ok(Number.isFinite(v) && Math.abs(v-w)<=Math.abs(w)*1e-9+1e-14, v+" != "+w);
}

export function tetrahedronReference({nodes,elements},loadN,area=0.01) {
  assert.deepEqual(nodes.map(n=>[n.x,n.y,n.z,n.fix_x,n.fix_y,n.fix_z,n.load_x,n.load_y,n.load_z]),[
    [0,0,0,true,true,true,0,0,0],[1.2,0,0,true,true,true,0,0,0],
    [0.1,1,0,true,true,true,0,0,0],[0.35,0.3,1,false,false,false,0,0,-loadN],
  ]);
  assert.deepEqual(elements.map(e=>[e.node_i,e.node_j]),[[0,1],[1,2],[2,0],[0,3],[1,3],[2,3]]);
  assert.ok(elements.every(e=>!e.material_id && e.area===area && e.youngs_modulus===70e9));
  // Resolve the vertical load onto the base triangle by statics. Each inclined
  // member spans 1 m in z. The three doubly fixed base members do no work.
  const lengths=[Math.hypot(.35,.3,1),Math.hypot(.85,.3,1),Math.hypot(.25,.7,1)];
  const c=.3, b=(.35-.1*c)/1.2;
  const verticalN=[1-b-c,b,c].map(weight=>weight*loadN);
  const forces=verticalN.map((v,i)=>-v*lengths[i]);
  const energyJ=forces.reduce((sum,f,i)=>sum+f*f*lengths[i]/(2*70e9*area),0);
  // Each inclined member gives (apex - support) dot u = N L² / EA.
  const q=forces.map((f,i)=>f*lengths[i]**2/(70e9*area));
  const ux=(q[0]-q[1])/1.2, uy=q[0]-q[2]-.1*ux;
  return {loadN,verticalN,energyJ,ux,uy,uzMm:-2*energyJ/loadN*1000,
    stressesMPa:[0,0,0,...forces.map(f=>f/area/1e6)]};
}

export function checkTetrahedron(input,result,expected) {
  const reading=trussReading(input,result);
  const {ux,uy,uz}=result.nodes[3];
  near(ux,expected.ux);
  near(uy,expected.uy);
  near(uz*1000,expected.uzMm);
  near(reading.energyJ,expected.energyJ);
  near(result.total_strain_energy,expected.energyJ);
  reading.stressesMPa.forEach((s,i)=>near(s,expected.stressesMPa[i]));

  // Recover support forces from the signed axial forces, independent of the
  // displacement-based reading. Check force and moment about the origin.
  const reactions=Array.from({length:3},()=>[0,0,0]);
  for (const {node_i:i,node_j:j,axial_force,length} of result.elements) {
    for (const [axis,k] of ["x","y","z"].entries()) {
      const f=axial_force*(input.nodes[j][k]-input.nodes[i][k])/length;
      reactions[i][axis]-=f;
      if (j!==3) reactions[j][axis]+=f;
    }
  }
  reactions.forEach((f,i)=>near(f[2],expected.verticalN[i]));
  const force=[0,0,0],moment=[0,0,0];
  for (const [i,[fx,fy,fz]] of [...reactions,[0,0,-expected.loadN]].entries()) {
    const {x,y,z}=input.nodes[i];
    force[0]+=fx; force[1]+=fy; force[2]+=fz;
    moment[0]+=y*fz-z*fy; moment[1]+=z*fx-x*fz; moment[2]+=x*fy-y*fx;
  }
  const residualN=Math.hypot(...force), residualNm=Math.hypot(...moment);
  assert.ok(residualN<1e-9 && residualNm<1e-9,"tetrahedron equilibrium");
  return {...reading,uzMm:uz*1000,reactionsN:reactions,residualN,residualNm};
}
