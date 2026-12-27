import { Bridge, guardBindings, type Adapter, type Request, type Reply, type Scope } from "./lese-bridge.ts";

export type Exchange = (request:Request) => Promise<Reply>;
type Invoke = (command:string, payload:object) => Promise<unknown>;
type Channel = new() => { onmessage: (request:Request) => void };

// Admission is the only correctable native failure. Do not carry a VM
// message, source or error object across the boundary to the planner.
function nativeFailure(error: unknown, untouched: boolean) {
  const message = error instanceof Error ? error.message : error;
  if (untouched && typeof message==="string") {
    if (message==="lese:admission") return Error(message);
    const match = /^lese:admission:(syntax|control|operation|binding|operand|helper|complexity|result|entry|lse\d{4}:([1-9]\d{0,3}):([1-9]\d{0,3}))$/.exec(message);
    if (match && (!match[2] || (Number(match[2])<=8193 && Number(match[3])<=8193))) {
      return Object.assign(Error("lese:admission"), {diagnostic:match[1]});
    }
  }
  return Error("lese:transport");
}

// Only desktop shells own a carrier. Workbench uses an already paired private port.
export async function runNativeLese(invoke: Invoke, scope: Scope, source: string, exchange: Exchange,
  signal: AbortSignal, args: Record<string,string> = {}) {
  const Channel = (window as unknown as { __TAURI__?: {core?:{Channel?: Channel}} }).__TAURI__?.core?.Channel;
  if (!Channel || signal.aborted) throw Error("lese:unavailable");
  const effects = new Channel();
  let closed = false, started = false;
  const reply = (reply: Reply | null) => invoke("lese_reply", {session:scope.session,reply});
  const cancel = () => { closed = true; void reply(null).catch(() => {}); };
  signal.addEventListener("abort",cancel,{once:true});
  effects.onmessage = async request => {
    started = true;
    try {
      if (closed || request.window!==scope.window || request.epoch!==scope.epoch ||
          request.session!==scope.session) throw Error("lese:scope");
      const response = await exchange(request);
      if (!closed) await reply(response);
    } catch { cancel(); }
  };
  try {
    let raw: unknown;
    try {
      raw = await invoke("lese_execute",{scope,source,arguments:args,effects});
    } catch (error) {
      throw nativeFailure(error, !started && !closed && !signal.aborted);
    }
    if (closed || typeof raw!=="string") throw Error("lese:transport");
    let report;
    try { report = JSON.parse(raw); } catch { throw Error("lese:transport"); }
    if (!report?.result || report.possible_partial_effects || report.execution_failure ||
        report.status==="failed" || report.status==="cancelled") throw Error("lese:transport");
    return report;
  } finally {
    signal.removeEventListener("abort",cancel);
    closed = true;
  }
}

// Host-authored routines use fixed control names. Neither model responses nor
// form values are spliced into Lese source.
export function visitProgram(output: string, action?: string) {
  for (const name of action === undefined ? [output] : [output, action]) {
    if (!/^[a-z][a-z0-9_]{0,63}$/.test(name)) throw Error("lese:control");
  }
  const read = `bind(p: gui.find(name: "${output}"), body:
  bind(v: gui.observe(target: p), body:
    field(value: v, name: "value")))`;
  return action ? `fn main() =
  bind(b: gui.find(name: "${action}"), body:
  bind(s: gui.observe(target: b), body:
  bind(sent: gui.click(target: b, expected_revision: field(value: s, name: "revision")), body:
  ${read})))` : `fn main() =
  ${read}`;
}

export async function runObservedLese({ invoke, scope, source, signal, controls, check, output, action, control }: {
  invoke: Invoke; scope: Scope; source: string; signal: AbortSignal; controls: Record<string, Adapter>;
  check: () => void; output: string; action?: string; control?: string;
}) {
  if (control !== undefined && (control !== action || !Object.hasOwn(controls, control))) throw Error("lese:control");
  const visit = registeredVisit(scope, controls, check);
  try {
    const raw = await runNativeLese(invoke, scope, source, visit.handle, signal, control ? {control} : {});
    check();
    const result = (raw as { result?: { type?: string; value?: unknown } })?.result;
    if (result?.type !== "string" || typeof result.value !== "string") throw Error("lese:readback");
    visit.verify(result.value, output, action);
    return result.value;
  } finally { visit.close(); }
}

export function registeredVisit(scope:Scope, controls:Record<string,Adapter>, requireLive:()=>void) {
  requireLive();
  const live = new Bridge(scope);
  guardBindings(live,requireLive);
  const count = Object.keys(controls).length;
  for (const [name, adapter] of Object.entries(controls)) live.register(name, adapter);
  const trace: { op:string; name?:string; read?:string }[] = [];
  const handle = async (request: Request) => {
    requireLive();
    if (trace.length >= 256) throw Error("lese:limit");
    const response = await live.handle(request);
    requireLive();
    const name = (request.arguments.target as {name?:string})?.name;
    const read = request.operation === "gui.observe" && response.status==="ok"
      ? (response.value as {value?:string})?.value : undefined;
    trace.push({op: request.operation, name, read});
    return response;
  };
  // Neither the VM's automatic inventories nor a guessed return value count
  // as an observation made by the authored script after its own last action.
  function verify(value: unknown, result: string, click?: string) {
    requireLive();
    const body = trace.slice(1+2*count, -count);
    const actions = body.filter(t => t.op==="gui.click" || t.op==="gui.set_text");
    const clicks = actions.filter(t => t.op==="gui.click");
    const last = actions.at(-1);
    const observations = body.slice(last ? body.indexOf(last)+1 : 0)
      .filter(t => t.op==="gui.observe" && t.name===result);
    if (!count || trace[0]?.op!=="gui.list" || typeof value!=="string" || !observations.length ||
        (click ? clicks.length!==1 || clicks[0].name!==click || clicks[0]!==last : actions.length!==0) ||
        observations.at(-1)?.read!==value || controls[result].read().value!==value) {
      throw Error("lese:readback");
    }
    return body.map(t => [t.op,t.name]);
  }
  return { handle, verify, close:()=>live.close() };
}
