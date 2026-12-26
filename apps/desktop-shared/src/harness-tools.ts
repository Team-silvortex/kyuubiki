// The host supplies element contracts, not studies. No geometry, loads, study
// names or example answers are injected into a model request.
import { harness, poolMethods } from "./harness-channel.ts";
export { harness, poolMethods };

type Column = readonly [name: string, unit: string, min: number, max: number];
const c = (name: string, unit: string, min = -1e12, max = 1e12): Column => [name, unit, min, max];
const flag = (name: string) => c("fix_" + name, "bool", 0, 1);
const xyz = (s: string) => c(s, "m", -1e4, 1e4);
const force = (s: string) => c("load_" + s, "N");
const area = c("area", "m²", 1e-14, 1e4);
const young = c("youngs_modulus", "Pa", 1, 1e15);
const expansion = c("thermal_expansion", "1/K", -1, 1);
const section = c("section_modulus", "m³", 1e-20);
const flexure = [young, c("moment_of_inertia", "m⁴", 1e-24), section, c("distributed_load_y", "N/m")];
const transverse = [xyz("x"), flag("y"), flag("rz"), force("y"), c("moment_z", "N·m")];
const longitudinal = [xyz("x"), flag("x"), force("x")];
const temperatureDelta = c("temperature_delta", "K", -1e5, 1e5);
const planar = [xyz("x"), xyz("y"), flag("x"), flag("y"), force("x"), force("y")];
const spatial = [xyz("x"), xyz("y"), xyz("z"), flag("x"), flag("y"), flag("z"), force("x"), force("y"), force("z")];
const displacement = {max_displacement:"m"};
const stress = {max_stress:"Pa"};
const bending = {...displacement, ...stress, max_rotation:"rad", max_moment:"N·m"};
const truss = {...displacement, ...stress};
const nodes2 = {ux:"m",uy:"m"};
const nodes3 = {...nodes2,uz:"m"};
const beam = {uy:"m", rz:"rad"};

function element(id: string, nodes: Column[], members: Column[], quantities: Record<string,string>,
  probes: Record<string,string>, minNodes=2) {
  return {id:"solve_"+id, kind:id, nodes, members, quantities, probes, minNodes};
}
export type HarnessTool = ReturnType<typeof element>;

const tools = [
  element("spring_1d", longitudinal, [c("stiffness","N/m",1e-12,1e16)],
    {...displacement,max_force:"N"}, {ux:"m"}),
  element("torsion_1d", [xyz("x"),flag("rz"),c("torque_z","N·m")],
    [c("shear_modulus","Pa",1,1e15), c("polar_moment","m⁴",1e-24), section],
    {max_rotation:"rad",max_torque:"N·m",...stress}, {rz:"rad"}),
  element("heat_bar_1d", [xyz("x"),flag("temperature"),c("temperature","°C",-273.15,1e5),c("heat_load","W")],
    [area,c("conductivity","W/(m·K)",1e-12)], {max_temperature:"°C",max_heat_flux:"W/m²"}, {temperature:"°C"}),
  element("spring_2d", planar, [c("stiffness","N/m",1e-12,1e16)], {...displacement,max_force:"N"}, nodes2),
  element("spring_3d", spatial, [c("stiffness","N/m",1e-12,1e16)], {...displacement,max_force:"N"}, nodes3),
  element("thermal_bar_1d", [...longitudinal,temperatureDelta], [area,young,expansion],
    {...truss,max_axial_force:"N"}, {ux:"m"}),
  element("beam_1d", transverse, flexure, bending, beam),
  element("truss_2d", planar, [area,young], truss, nodes2),
  // Workbench's spatial truss import requires at least three joints.
  element("truss_3d", spatial, [area,young], truss, nodes3, 3),
  element("thermal_truss_2d", [...planar,temperatureDelta], [area,young,expansion], {...truss,max_axial_force:"N"}, nodes2),
  element("thermal_truss_3d", [...spatial,temperatureDelta], [area,young,expansion], {...truss,max_axial_force:"N"}, nodes3, 3),
  element("thermal_beam_1d", transverse, [...flexure,expansion,c("section_depth","m",1e-8,1e3),
    c("temperature_gradient_y","K/m")], {...bending,max_temperature_gradient:"K/m"}, beam),
];


export const availableTools = (raw: unknown) => {
  const methods = new Set(poolMethods(raw));
  return tools.filter(t => methods.has(t.id));
};
export function toolFor(id: unknown, methods: string[]) {
  const tool = tools.find(t => t.id===id && methods.includes(t.id));
  if (!tool) throw Error("harness:unsupported_tool");
  return tool;
}

export function capabilityCards(methods: string[]) {
  const columns = (items: Column[]) => items.map(([name,unit]) => name+":"+unit);
  return availableTools(methods).map(t => ({
    tool:t.id, nodes:columns(t.nodes), members:["node_i","node_j",...columns(t.members)],
    minNodes:t.minNodes, results:t.quantities, nodal:t.probes,
  }));
}

export type Matrix = Array<Array<number | boolean>>;
export type Experiment = {tool: string; nodes: Matrix; members: Matrix};
type ModelRow = {id:string} & Record<string,number | boolean | string>;
export type StudyInput = {nodes:ModelRow[]; elements:ModelRow[]};

export function objectWith(raw:unknown, fields:string[]) {
  if (!raw || typeof raw!=="object" || Array.isArray(raw) || Object.keys(raw).length!==fields.length ||
      fields.some(k=>!Object.hasOwn(raw,k))) throw Error("harness:shape");
  return raw as Record<string,unknown>;
}

function cells(row: unknown, columns: Column[], part:string, i:number) {
  if (!Array.isArray(row) || row.length!==columns.length)
    throw Error("harness:columns:"+part+":"+i);
  return columns.map(([key,unit,min,max],j) => {
    const value:unknown = row[j];
    if (unit==="bool" && typeof value==="boolean") return value;
    if (typeof value!=="number" || !Number.isFinite(value) || value<min || value>max ||
        (unit==="index" && !Number.isSafeInteger(value)) || (unit==="bool" && value!==0 && value!==1))
      throw Error("harness:range:"+part+":"+i+":"+key);
    return unit==="bool" ? Boolean(value) : value===0 ? 0 : value;
  });
}

// Use the same canonical values in the Lese receipt, request and readback.
// A model cannot add an endpoint, project reference, artifact path or source.
export function experiment(raw:unknown, methods:string[]): Experiment {
  const x = objectWith(raw,["tool","nodes","members"]);
  const t = toolFor(x.tool, methods);
  if (Array.isArray(x.nodes) && x.nodes.length<t.minNodes)
    throw Error("harness:min_nodes:"+t.minNodes);
  if (!Array.isArray(x.nodes) || x.nodes.length>harness.maxNodes ||
      !Array.isArray(x.members) || !x.members.length || x.members.length>harness.maxMembers)
    throw Error("harness:size");
  const nodes = x.nodes.map((r,i) => cells(r,t.nodes,"nodes",i));
  const index = c("node","index",0,nodes.length-1);
  const members = x.members.map((r,i) => cells(r,[index,index,...t.members],"members",i));
  const dimension = t.nodes.filter(([k])=>["x","y","z"].includes(k)).length;
  const coordinates = nodes.map(row=>row.slice(0,dimension).join(","));
  if (new Set(coordinates).size!==nodes.length) throw Error("harness:coincident");
  const fixed = (row:Matrix[number]) => t.nodes.some(([,u],j)=>u==="bool" && row[j]===true);
  if (!nodes.some(fixed)) throw Error("harness:free_body");
  const links = nodes.map(()=>new Set<number>());
  for (const row of members) {
    const i=row[0] as number, j=row[1] as number;
    if (i===j || links[i].has(j)) throw Error("harness:connectivity");
    if (dimension===1 && !(nodes[i][0]<nodes[j][0])) throw Error("harness:orientation");
    links[i].add(j);
    links[j].add(i);
  }
  const reached = new Set([0]);
  for (const i of reached) links[i].forEach(j=>reached.add(j));
  if (reached.size!==nodes.length) throw Error("harness:disconnected");
  return {tool:t.id,nodes,members};
}

export function solverInput(x:Experiment): StudyInput {
  const t=toolFor(x.tool,[x.tool]);
  const row=(id:string,keys:string[],values:Matrix[number]): ModelRow => {
    const obj:ModelRow={id};
    keys.forEach((key,j)=>{ obj[key]=values[j]; });
    return obj;
  };
  return {
    nodes:x.nodes.map((r,i)=>row("n"+i,t.nodes.map(([k])=>k),r)),
    elements:x.members.map((r,i)=>row("e"+i,["node_i","node_j",...t.members.map(([k])=>k)],r)),
  };
}
