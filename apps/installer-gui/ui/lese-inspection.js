import { observation, navigation as navigate } from "./shared/leselang-gui-observation.js";
import { registeredVisit, runNativeLese } from "./shared/lese-visit.js";

// The Installer owns this routine. The mailbox carries no script or service command.
export const openInspection = `fn main() =
  bind(b: gui.find(name: "open_services"), body:
  bind(s: gui.observe(target: b), body:
  bind(sent: gui.click(target: b, expected_revision: field(value: s, name: "revision")), body:
  bind(p: gui.find(name: "current_page"), body:
  bind(v: gui.observe(target: p), body:
    field(value: v, name: "value"))))))`;

// Service inspection is separate from navigating to the page. A command
// handler may take longer than a VM effect: prepare once, then observe the
// actual native receipt with a fresh, read-only registry.
export const requestInspection = `fn main() =
  bind(b: gui.find(name: "inspect_solvers"), body:
  bind(s: gui.observe(target: b), body:
  bind(sent: gui.click(target: b, expected_revision: field(value: s, name: "revision")), body:
  bind(p: gui.find(name: "inspection_request"), body:
  bind(v: gui.observe(target: p), body:
    field(value: v, name: "value"))))))`;

export const readInspection = `fn main() =
  bind(p: gui.find(name: "solver_receipt"), body:
  bind(v: gui.observe(target: p), body:
    field(value: v, name: "value")))`;

const ticket=/^inspect-(truss|stand|beam|field)-[0-9a-f]{32}$/;
const fieldMethods=[
  "solve_electrostatic_plane_triangle_2d","solve_heat_plane_triangle_2d","solve_thermal_plane_triangle_2d",
  "solve_electrostatic_plane_quad_2d","solve_heat_plane_quad_2d",
];
export function checkedInspection(inspection, result) {
  const kind=typeof inspection==="string" && ticket.exec(inspection)?.[1];
  if (!kind || result?.ticket!==inspection ||
      !Number.isSafeInteger(result.count) || result.count<1 || result.count>8)
    throw Error("inspection:changed");
  if (kind==="field") {
    if (Object.hasOwn(result,"solver") || !Array.isArray(result.solvers) ||
        result.solvers.length!==fieldMethods.length || !fieldMethods.every((method,i)=>result.solvers[i]===method))
      throw Error("inspection:changed");
    return {solvers:fieldMethods.slice(),count:result.count};
  }
  const solver={beam:"solve_beam_1d",stand:"solve_truss_3d",truss:"solve_truss_2d"}[kind];
  if (result.solver!==solver || Object.hasOwn(result,"solvers")) throw Error("inspection:changed");
  return {solver,count:result.count};
}

export async function inspectServices(invoke, navigation, visit, signal, available, revision) {
  const {id, inspection, expires} = visit;
  let expected = revision;
  const live = () => {
    if (!available() || !Number.isSafeInteger(expected) || navigation.revision()!==expected ||
        typeof inspection!=="string" || !ticket.test(inspection) ||
        visit.id!==id || visit.inspection!==inspection || !Number.isFinite(expires) ||
        signal.aborted || Date.now() >= expires) throw Error("inspection:expired");
  };
  const visible = () => {
    live();
    if (navigation.page()!=="services" || !document.querySelector('[data-panel="services"].panel-visible'))
      throw Error("inspection:view");
  };
  async function run(source, controls, check, output, action) {
    const scope = {window:"installer",epoch:id,session:crypto.randomUUID()};
    const bridge = registeredVisit(scope,controls,check);
    try {
      const report = await runNativeLese(invoke,scope,source,bridge.handle,signal);
      if (report?.result?.type!=="string") throw Error("inspection:readback");
      const value = report.result.value;
      bridge.verify(value,output,action);
      return value;
    } finally { bridge.close(); }
  }
  const page = observation("Installer", navigation.page.bind(navigation));
  const initial = page.read().value;
  const controls = {
    current_page:page,
    open_services:navigate("Inspect services",page,(where,n)=>where===initial && n===0,
      ()=>{ live(); navigation.navigate("services"); expected++; }),
  };
  if (await run(openInspection,controls,live,"current_page","open_services")!=="services")
    throw Error("inspection:view");
  let nonce;
  const prepared = observation("Inspection request",()=>nonce ?? "ready");
  const token = await run(requestInspection,{
    inspection_request:prepared,
    inspect_solvers:navigate("Inspect running solvers",prepared,(s,n)=>s==="ready" && !n,
      ()=>{ nonce=crypto.randomUUID(); }),
  },visible,"inspection_request","inspect_solvers");
  visible();
  if (!nonce || token!==nonce) throw Error("inspection:readback");
  const result = await invoke("inspect_claimed_study",{id});
  visible();
  const receipt = checkedInspection(inspection,result);
  const value = JSON.stringify({nonce,...receipt});
  const read = await run(readInspection,{solver_receipt:observation("Verified solvers",()=>value)},
    visible,"solver_receipt");
  visible();
  if (read!==value) throw Error("inspection:readback");
  return receipt;
}
