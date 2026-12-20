"use client";

import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import {
  validateAssistantEndpoint, assistantOriginGrant, AssistantConnectionError, subscribeAssistantTrust,
} from "@/lib/assistant/model-connection";
import { requestBeamProposal } from "@/lib/assistant/beam-proposal";
import { pilotJobLimit } from "@/lib/workbench/beam-pilot";
import type { CaseProgress } from "@/lib/workbench/load-case-series";
import { beamDesignCopy } from "./beam-design-copy";
import type { BeamDesignController } from "../workbench-beam-design";
import { useModelInspection } from "./workbench-model-inspection";
import { loadCaseCopy } from "./load-case-copy";
import { beamPilotCopy } from "./beam-pilot-copy";
import css from "./workbench-beam-design.module.css";
import tools from "./workbench-model-tools.module.css";

type Source = {
  assistantApiBaseUrl: string; assistantModel: string; assistantApiKey: string;
  assistantMode: string; loadedModelName: string | null;
  setAssistantMode(mode: "llm"): void; setAssistantWindowOpen(open: boolean): void;
};
type Connection = { origin: string; model: string; request(signal: AbortSignal): Promise<unknown> };
const PilotContext = createContext<{ connection: Connection | null; setup(): void } | null>(null);

function RequestElapsed() {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const start = performance.now();
    const timer = window.setInterval(() => setSeconds(Math.floor((performance.now() - start) / 1000)), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return <bdi role="timer" aria-live="off" dir="ltr">{seconds} s</bdi>;
}

export function BeamPilotProgress({ progress }: { progress: CaseProgress }) {
  const { language } = useModelInspection();
  const labels = beamDesignCopy(language);
  const counts = new Map<string, number>();
  for (const row of progress.rows) {
    if (row.workerId) counts.set(row.workerId, (counts.get(row.workerId) ?? 0) + 1);
  }
  const complete = progress.status === "completed";
  return <section className={css.pilot} data-pilot-receipts="">
    <div className={css.stages}>
      <span>API ✓</span>
      <strong aria-current={!complete ? "step" : undefined}>FEM{complete ? " ✓" : ""}</strong>
      <span aria-current={complete ? "step" : undefined}>{labels.results}</span>
    </div>
    {[...counts].map(([worker, count]) => <div className={css.receipt} key={worker}>
      <bdi dir="ltr" title={worker}>{worker.replace(/^rust-agent-rpc@/, "")}</bdi>
      <b>{count}</b>
    </div>)}
    {!complete && <small>{labels.nominal} (N) · {labels.adverse} (W)</small>}
  </section>;
}

// Only this owner sees settings. Neither the programmable sweep nor its report contains a key.
export function BeamPilotProvider({ source, children }: { source: Source; children: ReactNode }) {
  const { assistantApiBaseUrl: base, assistantModel: model, assistantApiKey: key, assistantMode: mode,
    loadedModelName, setAssistantMode, setAssistantWindowOpen } = source;
  const value = useMemo(() => {
    if (loadedModelName !== "cantilever-load-sweep") return null;
    const url = validateAssistantEndpoint(base);
    const connection = mode === "llm" && model.trim() && url.ok && url.origin
      ? { origin: url.origin, model, request: (signal: AbortSignal) => requestBeamProposal(base, model, key, signal) }
      : null;
    return { connection, setup() { setAssistantMode("llm"); setAssistantWindowOpen(true); } };
  }, [base, model, key, mode, loadedModelName, setAssistantMode, setAssistantWindowOpen]);
  return <PilotContext.Provider value={value}>{children}</PilotContext.Provider>;
}

export function BeamPilot({ controller, enabled, children }: {
  controller: BeamDesignController; enabled: boolean; children: ReactNode;
}) {
  const context = useContext(PilotContext);
  const { language } = useModelInspection();
  const copy = beamPilotCopy(language);
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  const { sweep } = controller;
  const show = !!context && enabled && sweep.isPilotSample();
  const connection = context?.connection;
  const grant = useSyncExternalStore(subscribeAssistantTrust,
    () => assistantOriginGrant(connection?.origin ?? ""), () => undefined);
  useLayoutEffect(() => {
    setPending(false);
    setError("");
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, [connection, grant, show, sweep]);
  if (!show) return children;
  const ready = connection && (!!grant || !validateAssistantEndpoint(connection.origin).requiresTrust);

  async function run() {
    if (!connection || !ready || request.current) return;
    const active = new AbortController();
    request.current = active;
    setPending(true);
    setError("");
    try {
      await controller.pilot(() => connection.request(active.signal), active.signal);
    } catch (e) {
      if (active.signal.aborted || request.current !== active) return;
      setError(e instanceof AssistantConnectionError ? copy.failed + " · " + e.code : copy.invalid);
    } finally {
      if (request.current === active) {
        request.current = null;
        setPending(false);
      }
    }
  }

  return <>
    <div className={tools.commands}>
      <button type="button" className="ghost-button" data-pilot-toggle="" aria-expanded={open}
        disabled={pending} onClick={() => { setError(""); setOpen(!open); }}>{open ? "▾ " : "▸ "}{copy.title}</button>
    </div>
    {open && <section className={css.pilot} data-pilot-panel="">
      <span>{copy.consent}</span>
      <bdi dir="ltr">200 mm · 1 / 2 / 3 N · ≤ 1 mm · ≤ 15 MPa</bdi>
      <bdi dir="ltr">A / B · ±25 μm · E ±3 / 5% · F ±10%</bdi>
      <strong>1 API · ≤ {pilotJobLimit} FEM</strong>
      {connection && <bdi dir="ltr">{connection.model} · {connection.origin}</bdi>}
      {pending && <div className={tools.identity} data-pilot-waiting="">
        <span role="status">{copy.wait}</span>
        <RequestElapsed />
      </div>}
      {error && <span role="alert" className={tools.issue}>{error}</span>}
      <div className={tools.commands}>
        {pending ? <button type="button" className="ghost-button" data-pilot-cancel="" onClick={() => {
          request.current?.abort();
          setError(copy.cancelled);
        }}>{loadCaseCopy(language).stop}</button> : ready ?
          <button type="button" className="ghost-button" data-pilot-start="" onClick={run}>{copy.start}</button> :
          <button type="button" className="ghost-button" data-pilot-configure="" onClick={context.setup}>{copy.setup}</button>}
      </div>
    </section>}
    <div hidden={open} className={css.manual}>{children}</div>
  </>;
}
