import { captureWorkbenchApiAuthority } from "@/lib/api/auth-context";
import { validateDurableDirectHandle } from "@/lib/api/durable-direct-client";
import { durableDirectRecoveryCopy } from "./durable-direct-recovery-copy";

type Decision = "approved" | "declined" | "expired" | "unavailable";

// The embedded editor has a different origin from the desktop shell. A blocked
// window.confirm there returns false without giving the human a decision.
export async function confirmDirectCancellation(
  payload: Record<string, unknown>, language: string, session?: AbortSignal, route?: AbortSignal,
) {
  const signals = [session, route].filter((signal): signal is AbortSignal => !!signal);
  const { confirmation: copy, safety } = durableDirectRecoveryCopy(language);
  const pinned = Object.freeze({ ...payload });
  let current = () => false;
  let decision: Decision;
  try {
    const { endpoint, executionId, storeId, requestDigest, processInstanceId } = pinned;
    if (typeof endpoint !== "string" || typeof executionId !== "string"
      || (storeId !== undefined && typeof storeId !== "string")
      || typeof processInstanceId !== "string" || !processInstanceId
      || typeof requestDigest !== "string" || !/^[0-9a-f]{64}$/.test(requestDigest)) throw new Error();
    validateDurableDirectHandle({ endpoint, execution_id: executionId, store_id: storeId });
    const authority = captureWorkbenchApiAuthority("/api/direct-mesh/tasks/inspect", "/api/direct-mesh/tasks/cancel");
    current = () => signals.every(signal => !signal.aborted) && authority();
    const target = [endpoint, executionId, storeId].filter(Boolean).join("\n");
    if (!current()) decision = "expired";
    else if (window.parent === window) {
      decision = window.confirm(`${copy.title}\n\n${target}\n\n${safety}`) ? "approved" : "declined";
    } else {
      decision = await promptCancellation(copy, target, safety, current, signals);
    }
    if (decision === "approved" && !current()) decision = "expired";
  } catch {
    decision = "unavailable";
  }
  return { pinned, current, decision, reason: decision === "approved" ? "" : copy[decision] };
}

function promptCancellation(copy: ReturnType<typeof durableDirectRecoveryCopy>["confirmation"], target: string, hint: string,
  current: () => boolean, signals: readonly AbortSignal[]): Promise<Decision> {
  const doc = window.document;
  if (doc.querySelector("dialog[open]")) return Promise.resolve("unavailable");
  const dialog = doc.createElement("dialog");
  dialog.className = "store-approval";
  dialog.dataset.directCancelApproval = "";
  dialog.setAttribute("aria-label", copy.title);
  const heading = doc.createElement("h3");
  heading.textContent = copy.title;
  const note = doc.createElement("p");
  note.textContent = hint;
  const identity = doc.createElement("code");
  identity.textContent = target;
  const row = doc.createElement("div");
  row.className = "button-row";
  const back = doc.createElement("button");
  back.textContent = copy.back;
  back.type = "button";
  back.autofocus = true;
  back.className = "ghost-button";
  const approve = doc.createElement("button");
  approve.textContent = copy.send;
  approve.type = "button";
  approve.className = "primary-button";
  approve.dataset.directCancelSend = "";
  row.append(back, approve);
  dialog.append(heading, identity, note, row);
  return new Promise(resolve => {
    let closed = false;
    const expire = () => finish("expired");
    const timeout = window.setTimeout(expire, 90000);
    function finish(answer: Decision) {
      if (closed) return;
      closed = true;
      window.clearTimeout(timeout);
      for (const signal of signals) signal.removeEventListener("abort", expire);
      window.removeEventListener("pagehide", expire);
      if (dialog.open) dialog.close();
      dialog.remove();
      resolve(answer);
    }
    back.onclick = () => finish("declined");
    dialog.oncancel = () => finish("declined");
    dialog.onclose = expire;
    for (const signal of signals) signal.addEventListener("abort", expire, { once: true });
    window.addEventListener("pagehide", expire, { once: true });
    approve.onclick = event => {
      if (!event.isTrusted || !dialog.open || !dialog.isConnected || !current()) return expire();
      finish("approved");
    };
    try {
      doc.body.append(dialog);
      dialog.showModal();
    } catch {
      finish("unavailable");
    }
  });
}
