import { observation, navigation as navigate } from "./shared/leselang-gui-observation.js";
import { runObservedLese, visitProgram } from "./shared/lese-visit.js";
import { poolMethods } from "./shared/harness-channel.js";

// Only the Installer chooses its controls. The mailbox carries no code. A slow
// service check gets a fresh, read-only visit for the native receipt.
export const openInspection = visitProgram("current_page", "open_services");
export const requestInspection = visitProgram("inspection_request", "inspect_solvers");
export const readInspection = visitProgram("solver_receipt");

const ticket=/^inspect-(truss|stand|beam|field|harness)-[0-9a-f]{32}$/;
const fieldMethods=[
  "solve_electrostatic_plane_triangle_2d","solve_heat_plane_triangle_2d","solve_thermal_plane_triangle_2d",
  "solve_electrostatic_plane_quad_2d","solve_heat_plane_quad_2d",
];
export function checkedInspection(inspection, result) {
  const kind=typeof inspection==="string" && ticket.exec(inspection)?.[1];
  if (!kind || result?.ticket!==inspection ||
      !Number.isSafeInteger(result.count) || result.count<1 || result.count>8)
    throw Error("inspection:changed");
  if (kind==="harness") {
    if (Object.hasOwn(result,"solver")) throw Error("inspection:changed");
    return {solvers:poolMethods(result.solvers),count:result.count};
  }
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
    return runObservedLese({ invoke, scope, source, signal, controls, check, output, action });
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
  // The verified native ticket binds the whole inventory. Never truncate a
  // method list to fit a Lese text field or expose addresses to the UI.
  const value = JSON.stringify(inspection.startsWith("inspect-harness-")
    ? {nonce, count:receipt.count, available:receipt.solvers.length} : {nonce,...receipt});
  const read = await run(readInspection,{solver_receipt:observation("Verified solvers",()=>value)},
    visible,"solver_receipt");
  visible();
  if (read!==value) throw Error("inspection:readback");
  return receipt;
}
