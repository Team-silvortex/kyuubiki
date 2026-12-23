import type { Truss3dJobInput } from "../api/fem-3d";
import type { Legs, StandBrief } from "../../../../desktop-shared/src/stand-mission";

// Fixed feet numbered by socket (not by the compressed node array).
// An omitted leg creates no isolated support. The apex is always node zero.
export function standInput(b:StandBrief,areas:Legs,index:number):Truss3dJobInput {
  const [load_x,load_y,load_z]=b.loadsN[index];
  const model:Truss3dJobInput={
    nodes:[{id:"T",x:0,y:0,z:b.heightMm/1000,fix_x:false,fix_y:false,fix_z:false,load_x,load_y,load_z}],
    elements:[],
  };
  const x=b.widthMm/2000,y=b.depthMm/2000;
  for (const [i,area] of areas.entries()) {
    if (!area) continue;
    const node_i=model.nodes.length;
    model.nodes.push({id:"P"+i,x:i===0 || i===3?-x:x,y:i<2?-y:y,z:0,
      fix_x:true,fix_y:true,fix_z:true,load_x:0,load_y:0,load_z:0});
    model.elements.push({id:"Leg"+i,node_i,node_j:0,area:area/1e6,youngs_modulus:b.modulusGPa*1e9});
  }
  return model;
}
