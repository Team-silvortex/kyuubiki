import type { Adapter } from "../../../../desktop-shared/src/lese-bridge";
import type { StudyExchange } from "../workbench/study-exchange";

const actions = {
  prepare_headless: "Prepare the current draft for the host. No submission.",
  verify_result: "Compare the submitted draft and completed job with the stored result. No display.",
  show_result: "Read back again and display the verified result without running a solver.",
} as const;
type Action = keyof typeof actions;
export type StudyExchangeGrant = {
  kind: StudyExchange["kind"];
  actions: readonly Action[];
};

function requireStep(ok: unknown, reason: string): asserts ok {
  if (!ok) throw Error("study:" + reason);
}

// The program sees only the next permitted atom. The host owns the actual
// JobRequest and the submission ID, including when it delegates to another VM.
export function studyExchangeVisit(exchange: StudyExchange, grant: StudyExchangeGrant) {
  requireStep(grant && Object.keys(grant).length === 2 && Array.isArray(grant.actions) &&
    (grant.kind === "axial_bar_1d" || grant.kind === "truss_3d"), "grant");
  const { kind } = grant;
  const allowed = new Set(grant.actions);
  requireStep(allowed.size === grant.actions.length && allowed.has("prepare_headless") &&
    [...allowed].every(name => Object.hasOwn(actions, name)) &&
    (!allowed.has("show_result") || allowed.has("verify_result")), "grant");

  requireStep(exchange.kind === kind, "kind_mismatch");
  exchange.check();
  let next: Action | null = "prepare_headless";
  let revision = 0, busy = false, needsRead = false, taken = false;
  let last = "";
  function idle() {
    exchange.check();
    requireStep(!busy, "busy");
  }
  function receipt(read: () => string): Adapter {
    return { read: () => ({role:"text_field", title:"Study handoff", value:read(), enabled:true, editable:false, clicks:0}) };
  }
  function open() {
    idle();
    requireStep(!needsRead, "readback_required");
    requireStep(next, "not_ready");
    const action = next;
    const id = ++revision;
    let prepared = "";
    function check() {
      idle();
      requireStep(revision === id, "expired");
    }
    const ready = JSON.stringify({phase:"ready",kind,step:action,nonce:crypto.randomUUID()});
    const controls: Record<string, Adapter> = {
      receipt: receipt(() => { check(); return prepared || ready; }),
      [action]: {
        read() {
          check();
          return {role:"button",title:action,value:action,enabled:!prepared,editable:false,clicks:Number(!!prepared)};
        },
        click(ctx) {
          ctx.commit(() => {
            check();
            requireStep(!prepared, "duplicate");
            prepared = JSON.stringify({phase:"prepared",kind,choice:action,nonce:crypto.randomUUID()});
          });
        },
      },
    };
    return {
      controls,
      card() {
        check();
        return {kind,step:action,options:{[action]:actions[action]}};
      },
      async confirm(observed: string) {
        check();
        ++revision;
        requireStep(prepared && observed === prepared, "receipt");
        busy = true;
        try {
          const reading = action === "verify_result" ? await exchange.verify() :
            action === "show_result" ? await exchange.show() : {};
          exchange.check();
          next = action === "verify_result" && allowed.has("show_result") ? "show_result" : null;
          needsRead = true;
          last = JSON.stringify({phase:"confirmed",kind,choice:action,...reading,nonce:crypto.randomUUID()});
          return last;
        } catch (error) {
          exchange.close();
          throw error;
        } finally {
          busy = false;
        }
      },
    };
  }
  function observe() {
    idle();
    requireStep(last, "unconfirmed");
    const id = revision;
    return {receipt:receipt(() => {
      idle();
      requireStep(revision === id, "expired");
      needsRead = false;
      return last;
    })};
  }
  return {
    open,
    observe,
    takeStudy(observed: string) {
      idle();
      requireStep(last && !needsRead && observed === last && !taken, "receipt");
      const request = exchange.takeStudy();
      taken = true;
      return request;
    },
    offerResult(submittedId: string, record: unknown) {
      idle();
      requireStep(taken && allowed.has("verify_result"), "grant");
      exchange.offerResult(submittedId, record);
      next = "verify_result";
    },
    close: exchange.close,
  };
}
