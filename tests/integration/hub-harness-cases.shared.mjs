// Independent analytic oracles for the editor ↔ solver contracts, never planner examples.
// The second solve consumes the measured temperatures, not the analytic answer.
export const coupled={
  id:"coupled",goal:"Left end fixed at 20 °C. Measure heat rise, then calculate unconstrained expansion using the measured nodes minus 20 °C.",
  input:{tool:"solve_heat_bar_1d",nodes:[[0,true,20,0],[0.2,false,0,2]],members:[[0,1,0.0001,200]]},
  next:"solve_thermal_bar_1d", metric:"max_temperature", secondMetric:"max_displacement",
  values:[20+2*0.2/(0.0001*200),0.2*23e-6*(0+20)/2],
  transfer({trial,input}) {
    return {temperatureFrom:{trial,referenceC:20},input:{tool:this.next,
      nodes:input.nodes.map(([x],i)=>[x,i===0,0]),
      members:[[0,1,input.members[0][2],70e9,23e-6]]}};
  },
};

const springs={tool:"solve_spring_1d",nodes:[[0,true,0],[0.12,false,0],[0.2,false,12]],
  members:[[0,1,3000],[1,2,6000]]};
const torsion={tool:"solve_torsion_1d",nodes:[[0,true,0],[0.18,false,0],[0.50,false,4]],
  members:[[0,1,8e10,1e-8,1e-6],[1,2,4e10,2e-8,2e-6]]};
export const cases=[
  {id:"spring",input:springs,goal:"两根串联弹簧，左端固定，长度 0.12 和 0.08 m，刚度 3000 和 6000 N/m，右端拉力 12 N。若位移超过 5 mm，将前一根刚度加倍复算。",
    metric:"max_displacement",values:[0.006,0.004],change:["members",0,"stiffness",6000]},
  {id:"torsion",input:torsion,goal:"A 0.5 m shaft fixed on the left. The first 0.18 m has G 80 GPa, J 1e-8 m4, W 1e-6 m3, the rest G 40 GPa, J 2e-8 m4, W 2e-6 m3. Compare terminal torque 4 and 2 Nm. Tip rotation ≤ 2 mrad.",
    metric:"max_rotation",values:[0.0025,0.00125],change:["nodes",2,"torque_z",2]},
];

cases.push({
  id:"heat",input:{tool:"solve_heat_bar_1d",nodes:[[0,true,20,0],[0.2,false,0,20]],members:[[0,1,0.01,100]]},
  goal:"Heat flux through a bar. Double the heat input.",metric:"max_temperature",
  values:[24,28],change:["nodes",1,"heat_load",40],
});

for (const thermal of [false,true]) {
  // One cantilever, constant rigidity. Compare end-load increments against PL^3/3EI.
  const properties=[2e11,1e-8,1e-6,0];
  if (thermal) properties.push(1.2e-5,0.02,0);
  const beam={tool:thermal?"solve_thermal_beam_1d":"solve_beam_1d",
    nodes:[[0,true,true,0,0],[0.25,false,false,-12,0]],members:[[0,1,...properties]]};
  cases.push({id:thermal?"thermal-beam":"beam",input:beam,
    goal:"Cantilever tip. Change load to 24 N.",metric:"max_displacement",
    values:[0.00003125,0.0000625],change:["nodes",1,"load_y",-24]});
}

// Restrain transverse motion at both nodes to recover the same 1D reference
// along x in either dimension. ΔL = FL/EA + αΔTL, or F/k.
for (const dimensions of [1,2,3]) {
  for (const kind of dimensions===1?["thermal_bar"]:["spring","truss","thermal_truss"]) {
    const heated=kind.startsWith("thermal_");
    const spring=kind==="spring";
    const node=(x,load)=>[x,...Array(dimensions-1).fill(0),x===0,...Array(dimensions-1).fill(true),
      load,...Array(dimensions-1).fill(0),...(heated?[20]:[])];
    const properties=spring?[5e4]:[0.001,1e11,...(heated?[1.2e-5]:[])];
    const split=dimensions===3 && !spring;
    const input={tool:"solve_"+kind+"_"+dimensions+"d",
      nodes:[node(0,0),...(split?[node(0.25,0)]:[]),node(0.5,200)],
      members:[[0,1,...properties],...(split?[[1,2,...properties]]:[])]};
    cases.push({id:kind+"-"+dimensions,input,goal:"Raise axial load from 200 N to 400 N.",
      metric:"max_displacement",values:spring?[0.004,0.008]:heated?[0.000121,0.000122]:[1e-6,2e-6],
      change:["nodes",input.nodes.length-1,"load_x",400]});
  }
}
