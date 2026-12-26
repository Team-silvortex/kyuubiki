import { registeredVisit } from "../../../../desktop-shared/src/lese-visit.ts";
import type { Adapter, Request } from "../../../../desktop-shared/src/lese-bridge";
import type { WorkflowParameterRange } from "../api/workflow-types";

export type ParameterLease = { signal: AbortSignal; valid(): boolean; stop(): void };
export type ParameterScalar = number | boolean | string;
export type ParameterField = {
  name: string; type: "number" | "boolean" | "string"; numeric?: WorkflowParameterRange;
};
export type ParameterAccess = "read" | "propose";
export type ParameterVisit = ReturnType<typeof openParameterVisit>;
export type ParameterInput = { value: ParameterScalar } | { reason: "outside_range" | "invalid_number" | "invalid_boolean" | "invalid_string" };
type Field = {
  instance: string;
  read(): ParameterScalar;
  parse(text: string): ParameterInput;
  preview(value: ParameterScalar | undefined): void;
  apply(value: ParameterScalar): ParameterScalar;
};
const id = () => crypto.randomUUID().replaceAll("-", "");

// These fixed names are deliberately unrelated to package-controlled names,
// node IDs and JSON paths. An authored script only sees one granted field.
export function openParameterVisit(field: ParameterField, access: ParameterAccess, inspector: Field, lease: ParameterLease) {
  const scope = { window: "workbench", epoch: id(), session: id() };
  const propose = access === "propose";
  const before = inspector.read();
  const descriptor = { instance: inspector.instance, name: field.name, type: field.type, before,
    ...(field.numeric && { numeric: structuredClone(field.numeric) }) };
  let closed = false, verified = false, staged: string | undefined;
  let proposed: ParameterScalar | undefined;
  let pressed = false;
  const receipt = (phase: string, extra?: object) =>
    JSON.stringify({ ...descriptor, phase, nonce: id(), ...extra });
  let value = receipt(propose ? "ready" : "observed");
  const check = () => {
    if (closed || !lease.valid() || inspector.read() !== before) throw Error("parameter:stale");
  };
  const controls: Record<string, Adapter> = {
    receipt: { read: () => ({ role: "text_field", title: "Parameter receipt", value,
      enabled: true, editable: false, clicks: 0 }) },
  };
  if (propose) {
    controls.parameter = {
      read: () => ({ role: "text_field", title: field.name, value: staged ?? String(before),
        enabled: !pressed, editable: staged === undefined, clicks: 0 }),
      setText(text, ctx) {
        ctx.commit(() => {
          check();
          if (staged !== undefined || pressed) throw Error("parameter:consumed");
          staged = text;
        });
      },
    };
    controls.propose = {
      read: () => ({ role: "button", title: "Preview parameter", value: field.name,
        enabled: staged !== undefined && !pressed, editable: false, clicks: Number(pressed) }),
      click(ctx) {
        ctx.commit(() => {
          check();
          if (staged === undefined || pressed) throw Error("parameter:consumed");
          pressed = true;
          const parsed = inspector.parse(staged);
          if ("reason" in parsed) {
            value = receipt("rejected", { reason: parsed.reason });
            return;
          }
          proposed = parsed.value;
          value = receipt(proposed === before ? "unchanged" : "prepared", { proposed });
        });
      },
    };
  }
  const bridge = registeredVisit(scope, controls, check);
  function abandon() {
    if (closed) return;
    closed = true;
    bridge.close();
    if (verified && proposed !== undefined && proposed !== before) inspector.preview(undefined);
  }
  lease.signal.addEventListener("abort", abandon, { once: true });
  function close() { abandon(); lease.stop(); }
  async function handle(request: Request) {
    try {
      if (verified) throw Error("parameter:consumed");
      const reply = await bridge.handle(request);
      if (reply.status !== "ok") close();
      return reply;
    } catch (error) { close(); throw error; }
  }

  function verify(result: unknown) {
    try {
      check();
      if (verified) throw Error("parameter:consumed");
      const body = bridge.verify(result, "receipt", propose ? "propose" : undefined);
      if (propose && (!pressed || body.filter(([op]) => op === "gui.set_text").length !== 1))
        throw Error("parameter:readback");
      verified = true;
      bridge.close();
      if (proposed === undefined || proposed === before) close();
      else inspector.preview(proposed);
      return JSON.parse(value);
    } catch (error) { close(); throw error; }
  }

  // The script cannot invoke this. The trusted host must first verify the
  // actual VM result, review the proposal, then echo that exact receipt once.
  function confirm(observed: string) {
    try {
      check();
      if (!verified || proposed === undefined || proposed === before || observed !== value)
        throw Error("parameter:receipt");
      closed = true;
      inspector.preview(undefined);
      let actual: ParameterScalar;
      // Once dispatched, an exception may mean either the edit or its
      // independent readback failed. Never tell the caller it is safe to retry.
      try { actual = inspector.apply(proposed); }
      catch { throw Error("parameter:unconfirmed_check_draft"); }
      if (actual !== proposed) throw Error("parameter:unconfirmed_check_draft");
      return { ...JSON.parse(value), phase: "draft" as const, actual };
    } finally { close(); }
  }

  return {
    scope: { ...scope }, handle, verify, confirm, close,
    card: { ...structuredClone(descriptor), access,
      controls: Object.keys(controls),
      task: propose
        ? "Set parameter once as plain text, click propose once, then observe receipt and return its exact string. Preview only."
        : "Observe receipt and return its exact string. Read only." },
  };
}
