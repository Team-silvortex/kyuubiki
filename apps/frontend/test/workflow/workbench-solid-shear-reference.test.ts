import assert from "node:assert/strict";
import test from "node:test";
import { observeShearReference } from "../../src/lib/models/solid-shear-reference.ts";

const tet={id:"t",node_a:0,node_b:1,node_c:2,node_d:3};
function example() {
  const nodes=[[0,0],[2,0],[0,1],[2,1]].map(([x,y],i)=>({id:String(i),x,y,z:0,
    fix_x:false,fix_y:false,fix_z:false,load_x:y?350:-350,load_y:x?175:-175,load_z:0}));
  return {input:{nodes,elements:[{...tet,youngs_modulus:70e9,poisson_ratio:0.3}]},
    total_strain_energy:9.1e-6,max_displacement:2.6e-8,
    nodes:nodes.map(n=>({...n,ux:2.6e-8*n.y,uy:0,uz:0,displacement_magnitude:2.6e-8*n.y,reaction_x:0,reaction_y:0,reaction_z:0})),
    elements:[{...tet,strain_x:0,strain_y:0,strain_z:0,gamma_xy:2.6e-8,gamma_yz:0,gamma_zx:0,
      stress_x:0,stress_y:0,stress_z:0,shear_xy:700,shear_yz:0,shear_zx:0}]};
}
test("shear oracle detects absent balanced tractions and locally cancelling reactions",()=>{
  const r=example();
  assert.equal(observeShearReference([tet],r).passed,true);
  for (const n of r.input.nodes) n.load_x=n.load_y=0;
  const unloaded=observeShearReference([tet],r);
  assert.equal(unloaded.appliedErrorN,700);assert.equal(unloaded.passed,false);
  const s=example();s.nodes[0].reaction_z=0.1;s.nodes[1].reaction_z=-0.1;
  const stressed=observeShearReference([tet],s);
  assert.equal(stressed.reactionN,0.1);assert.equal(stressed.passed,false);
});
test("wrong shear plane or sign fails; incomplete element output is not a numerical verdict",()=>{
  const r=example();r.elements[0].shear_yz=700;r.elements[0].shear_xy=0;
  assert.equal(observeShearReference([tet],r).stressErrorPa,700);
  assert.equal(observeShearReference([tet],r).passed,false);
  const s=example();s.elements[0].gamma_xy*=-1;
  assert.equal(observeShearReference([tet],s).passed,false);
  s.elements[0].gamma_zx=NaN;
  assert.throws(()=>observeShearReference([tet],s),/strain/);
  const wrong=example();wrong.input.elements[0].poisson_ratio=0;
  assert.throws(()=>observeShearReference([tet],wrong),/material/);
});
