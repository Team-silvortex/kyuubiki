import assert from "node:assert/strict";
import test from "node:test";
import { observeAxialReference } from "../../src/lib/models/solid-axial-reference.ts";

const tet={id:"t0",node_a:0,node_b:1,node_c:2,node_d:3};
function example() {
  return {max_displacement:2e-8,total_strain_energy:3.5e-6,
    input:{elements:[{...tet,youngs_modulus:7e10,poisson_ratio:0}]},
    nodes:[{id:"end",x:2,y:1,z:0.5,ux:2e-8,uy:0,uz:0,displacement_magnitude:2e-8}],
    elements:[{...tet,stress_x:700,stress_y:0,stress_z:0,shear_xy:0,shear_yz:0,shear_zx:0}]};
}
test("axial reference checks transverse displacement, all stresses and total energy independently",()=>{
  assert.equal(observeAxialReference([tet],example()).passed,true);
  const transverse=example(); transverse.nodes[0].uy=3e-16;
  assert.equal(observeAxialReference([tet],transverse).passed,false);
  const shear=example();shear.elements[0].shear_zx=-1;
  assert.equal(observeAxialReference([tet],shear).stressErrorPa,1);
  const energy=example();energy.total_strain_energy=0;
  assert.equal(observeAxialReference([tet],energy).passed,false);
});
test("malformed evidence and foreign material or connectivity are errors, not a numerical verdict",()=>{
  const material=example();material.input.elements[0].poisson_ratio=0.27;
  assert.throws(()=>observeAxialReference([tet],material),/material/);
  const missing=example();missing.elements[0].stress_x=NaN;
  assert.throws(()=>observeAxialReference([tet],missing),/stress/);
  const bad=example();bad.elements[0].node_b=3;
  assert.throws(()=>observeAxialReference([tet],bad),/element/);
  const duplicate=example();duplicate.elements.push(duplicate.elements[0]);
  assert.throws(()=>observeAxialReference([tet],duplicate),/identity/);
});

function contraction() {
  const base=example();
  return {...base,max_displacement:Math.hypot(2e-8,3e-9,1.5e-9),
    input:{elements:[{...base.input.elements[0],poisson_ratio:0.30}]},
    nodes:[{...base.nodes[0],uy:-3e-9,uz:-1.5e-9,displacement_magnitude:Math.hypot(2e-8,3e-9,1.5e-9),
      reaction_y:0,reaction_z:0}],
    elements:[{...base.elements[0],strain_x:1e-8,strain_y:-3e-9,strain_z:-3e-9,
      gamma_xy:0,gamma_yz:0,gamma_zx:0}]};
}
test("Poisson reference resolves small transverse movements, stray support forces and shear independently",()=>{
  const check=(r:ReturnType<typeof contraction>)=>observeAxialReference([tet],r,"uniaxial_poisson");
  assert.equal(check(contraction()).passed,true);
  const z=contraction();z.nodes[0].uz+=3e-17; // Within axial tolerance but not transverse tolerance.
  assert.equal(check(z).passed,false);
  const force=contraction();force.nodes[0].reaction_y=-0.1;
  assert.equal(check(force).contraction?.transverseReactionN,0.1);
  assert.equal(check(force).passed,false);
  const shear=contraction();shear.elements[0].gamma_yz=4e-9;
  assert.equal(check(shear).contraction?.strainError,4e-9);
  assert.equal(check(shear).passed,false);
  shear.elements[0].gamma_yz=NaN;
  assert.throws(()=>check(shear),/strain/);
  const incomplete=contraction();incomplete.nodes[0].reaction_z=NaN;
  assert.throws(()=>check(incomplete),/reaction/);
  assert.throws(()=>observeAxialReference([tet],example(),"uniaxial_poisson"));
  assert.throws(()=>observeAxialReference([tet],contraction()),/material/);
});
