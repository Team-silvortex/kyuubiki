import assert from "node:assert/strict";

// Independent closed forms for these two unit coupons, not for general meshes.
// Coupling is the Workbench's synthetic 50*|E| nodal load, NOT a Joule law.
export function verifyProjection({rows,transfers,author,staged}) {
  const checks=[];
  for (const shape of ["triangle","quad"]) {
    const quad=shape==="quad";
    const items=rows.filter(r=>r.kind.endsWith("_plane_"+shape+"_2d"));
    const [electric,heat,solid]=items;
    const held=quad && !!(author || staged);
    assert.deepEqual(items.map(item=>item.kind.split("_")[0]),held?["electrostatic","heat"]:["electrostatic","heat","thermal"]);
    const links=transfers.filter(t=>t.grant.projectId===electric.projectId);
    assert.equal(links.length,2);
    for (const [i,{grant,receipt}] of links.entries()) {
      assert.equal(grant.versionId,items[i].versionId);
      assert.equal(grant.jobId,items[i].jobId);
      assert.equal(grant.from,items[i].kind);
      assert.equal(receipt.from,grant.from);
      assert.equal(grant.to,receipt.to);
      assert.equal(receipt.phase,i===1 && held?"held":"draft");
      if (items[i+1]) assert.equal(receipt.to,items[i+1].kind);
    }
    checks.push(verifyCellSolution(items,shape,held));
  }
  return checks;
}

// Recompute the actual boundary masks and loads independently of any
// transport-specific transfer receipts.
export function verifyCellSolution(items,shape,held) {
  const quad=shape==="quad";
  const [electric,heat,solid]=items;
  assert.equal(items.length,held ? 2 : 3);
  const coords=quad?[[0,0],[1,0],[1,1],[0,1]]:[[0,0],[1,0],[0,1]];
  const area=quad?1:0.5;
  const errors={heat_load:0,temperature:0,displacement_m:0,stress_Pa:0,energy_J:0,electric_field:0,potential:0};
  const check=(key,actual,expected,cancellationScale=0)=>{
    assert.ok(Number.isFinite(actual) && Number.isFinite(expected));
    const error=Math.abs(actual-expected);
    errors[key]=Math.max(errors[key],error);
    const floor=32*Number.EPSILON*cancellationScale;
    assert.ok(error<=Math.max(floor,2e-12*Math.max(1,Math.abs(expected))),key+": "+actual+" vs "+expected);
  };
  for (const item of items) {
    assert.equal(item.projectId,electric.projectId);
    const r=item.result;
    assert.equal(r.input.elements.length,1);
    const e=r.input.elements[0];
    assert.equal(e.thickness,0.05);
    assert.deepEqual([e.node_i,e.node_j,e.node_k,e.node_l].slice(0,coords.length),coords.map((_,i)=>i));
    assert.deepEqual(r.input.nodes.map(n=>[n.x,n.y]),coords);
    assert.deepEqual(r.input.nodes.map(n=>n.id),electric.result.input.nodes.map(n=>n.id));
    assert.deepEqual(r.nodes.map(n=>[n.index,n.id]),r.input.nodes.map((n,i)=>[i,n.id]));
  }
  const input=heat.result.input;
  assert.equal(input.elements[0].conductivity,45);
  assert.equal(electric.result.input.elements[0].permittivity,2);
  const prescribed=coords.map(([,y])=>quad || y===0);
  assert.deepEqual(input.nodes.map(n=>n.fix_temperature),prescribed);
  assert.deepEqual(electric.result.input.nodes.map(n=>n.fix_potential),prescribed);
  const field=10; // potential V=10(1-x)
  const load=50*field;
  check("electric_field",electric.result.max_electric_field,field);
  check("energy_J",electric.result.total_stored_energy,0.5*2*field**2*area*0.05);
  const temperatures=coords.map(([x],i)=>{
    const T=100-80*x;
    check("potential",electric.result.nodes[i].potential,field*(1-x));
    check("heat_load",input.nodes[i].heat_load,load);
    if (prescribed[i]) check("temperature",input.nodes[i].temperature,T);
    // Only free DOF is node 2 in the right triangle. Its shape function is y.
    const expected=prescribed[i]?T:T+load/(area*45*0.05);
    check("temperature",heat.result.nodes[i].temperature,expected);
    if (solid) check("temperature",solid.result.input.nodes[i].temperature_delta,expected);
    return expected;
  });
  check("temperature",heat.result.max_temperature,Math.max(...temperatures));
  const checkRow={shape,held,free:prescribed.filter(v=>!v).length,temperatures,errors};
  if (solid) {
    const r=solid.result, el=r.input.elements[0];
    assert.equal(el.youngs_modulus,210e9);
    assert.equal(el.poisson_ratio,0.33);
    assert.equal(el.thermal_expansion,quad?11e-6:12e-6);
    assert.deepEqual(r.input.nodes.map(n=>[n.fix_x,n.fix_y,n.load_x,n.load_y]),prescribed.map(f=>[f,f,0,0]));
    const strain=el.thermal_expansion*temperatures.reduce((a,b)=>a+b,0)/coords.length;
    // Plane stress. Triangle: free y extension and sigma_y=0. Quad: biaxial restraint.
    const dy=quad?0:(1+el.poisson_ratio)*strain;
    const stress=el.youngs_modulus*strain/(quad?1-el.poisson_ratio:1);
    check("displacement_m",r.max_displacement,dy);
    for (const [i,node] of r.nodes.entries()) {
      check("displacement_m",node.ux,0);
      check("displacement_m",node.uy,prescribed[i]?0:dy);
    }
    check("stress_Pa",r.max_stress,stress);
    check("stress_Pa",r.elements[0].stress_x,-stress);
    // Vanishing free stress is the difference of two stress-sized terms.
    check("stress_Pa",r.elements[0].stress_y,quad?-stress:0,stress);
    check("stress_Pa",r.elements[0].tau_xy,0,stress);
    // Quad mean(T^2) for a linear gradient differs from mean(T)^2.
    const density=quad?el.youngs_modulus*el.thermal_expansion**2*(100**2+100*20+20**2)/(3*(1-el.poisson_ratio))
      :0.5*stress*strain;
    check("energy_J",r.total_strain_energy,density*area*el.thickness);
    Object.assign(checkRow,{dy,stress,density});
  }
  if (held) {errors.displacement_m=null;errors.stress_Pa=null;}
  return checkRow;
}
