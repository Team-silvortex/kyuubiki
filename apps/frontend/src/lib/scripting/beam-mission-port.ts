import { beamMission, readStudyFailure, studyRequestId, validRounds } from "../../../../desktop-shared/src/beam-mission.ts";
import { missionSample, runBeamMission, type BeamMissionRecord, type MissionProgress } from "../workbench/beam-mission-run.ts";
import type { WithCaseSolver } from "../workbench/load-case-series.ts";

const nativeOrigins = new Set(["tauri://localhost", "http://tauri.localhost", "https://tauri.localhost"]);

export type MissionViewer = {
  language: string;
  rounds: number;
  progress?: MissionProgress;
  record?: BeamMissionRecord;
  error?: string;
};

type Environment = {
  sample: unknown;
  check(signal: AbortSignal): Promise<void>;
  solver(admit: () => boolean): WithCaseSolver;
  render(state: MissionViewer): void;
  studyReadout(record: BeamMissionRecord, language: string): object;
  exportWinner(record: BeamMissionRecord): string;
};

function readUsage(rows: unknown, limit: number) {
  const count = (n: number) => Number.isSafeInteger(n) && n >= 0;
  if (!Array.isArray(rows) || rows.length > limit) return;
  const visible: NonNullable<BeamMissionRecord["modelCalls"]> = [];
  for (const [index, row] of rows.entries()) {
    if (row?.round !== index + 1 || !count(row.ms)) return;
    const { input, output } = row.tokens ?? {};
    const status = count(row.status) && row.status >= 200 && row.status <= 599 ? row.status : undefined;
    visible.push({ round: row.round, ms: row.ms, ...(status && { status, requestId: studyRequestId(row.requestId) }),
      tokens: count(input) && count(output) ? { input, output } : undefined });
  }
  return visible;
}

export function settleBeamRecord(record: BeamMissionRecord, receipt: unknown, stopped: boolean): BeamMissionRecord {
  const ack = receipt as { phase?: string; jobs?: number; usage?: unknown; failure?: unknown } | undefined;
  const modelCalls = readUsage(ack?.usage, record.rounds);
  const grant = ack?.jobs === record.progress.jobs && ack?.phase === record.progress.phase;
  if (grant && (!stopped || record.progress.phase !== "done")) {
    const issue = ack.phase === "failed" && record.progress.reason === "proposal" && readStudyFailure(ack.failure);
    return { ...record, modelCalls, ...(issue && { modelFailure: issue }) };
  }
  const cancelled = ack?.phase === "stopped" && stopped && record.progress.phase !== "failed";
  const progress: MissionProgress = { ...record.progress, phase: cancelled ? "stopped" : "failed",
    reason: cancelled ? "stopped" : "unconfirmed" };
  return { ...record, modelCalls, progress, winners: [] };
}

// A fresh, single-use port is the task identity. No commands on the general
// project-selection channel, and no ambient access to the editor or its secrets.
export function mountBeamMission(host: Window, env: Environment) {
  if (host.parent === host) return () => {};
  let owned: MessagePort | undefined;
  let closed = false;
  const controller = new AbortController();
  const { signal } = controller;
  const leave = () => {
    owned?.postMessage({ type: "leaving" });
    closed = true;
    controller.abort();
    owned?.close();
    host.removeEventListener("message", receive);
    host.removeEventListener("pagehide", leave);
  };
  function receive(event: MessageEvent) {
    const d = event.data;
    if (closed || owned || event.source !== host.parent || !nativeOrigins.has(event.origin) ||
        d?.type !== beamMission.protocol) return;
    if (d.operation === "probe") {
      host.parent.postMessage({ type: beamMission.protocol, operation: "ready" }, event.origin);
    } else if (d.operation === "begin" && event.ports.length === 1 && validRounds(d.rounds)) {
      owned = event.ports[0];
      const language = typeof d.language === "string" ? d.language.slice(0, 12) : "en";
      void operate(owned, d.rounds, language);
    }
  }
  async function operate(port: MessagePort, rounds: number, language: string) {
    const start = Date.now();
    let contact = start;
    let outage = false;
    const admit = () => {
      const now = Date.now();
      if (!signal.aborted && (now - contact > 45_000 || now < start || now - start > beamMission.lifetimeMs)) {
        outage = true;
        controller.abort();
      }
      return !signal.aborted;
    };
    const pulse = host.setInterval(admit, 5000);
    let waiting: { round: number; resolve(value: unknown): void } | undefined;
    let settle: ((value?: unknown) => void) | undefined;
    let last: MissionProgress | undefined;
    const send = (message: object) => { if (!closed) port.postMessage(message); };
    const render = (fields: Partial<MissionViewer>) => {
      if (!closed) env.render({ language, rounds, progress: last, ...fields });
    };
    port.onmessage = ({ data }) => {
      if (data?.type === "settled") {
        settle?.(data);
        return;
      }
      if (!admit()) return;
      if (data?.type === "stop") controller.abort();
      if (data?.type === "pulse") {
        contact = Date.now();
        send({ type: "pong" });
      }
      if (data?.type === "choice" && waiting && data.round === waiting.round) {
        waiting.resolve(data.choice);
      }
    };
    port.onmessageerror = () => { outage = true; controller.abort(); };
    try {
      render({});
      const model = missionSample(env.sample);
      await env.check(signal);
      const computed = await runBeamMission({
        model, rounds, signal, withSolver: env.solver(admit),
        decide(round, feedback) {
          return new Promise((resolve, reject) => {
            if (!admit()) { reject(Error("stopped")); return; }
            const abort = () => done(undefined);
            const timer = host.setTimeout(abort, 125_000);
            function done(value: unknown) {
              waiting = undefined;
              signal.removeEventListener("abort", abort);
              host.clearTimeout(timer);
              resolve(value);
            }
            waiting = { round, resolve: done };
            signal.addEventListener("abort", abort, { once: true });
            send({ type: "next", round, feedback });
          });
        },
        observe(progress) {
          if (["done", "failed", "stopped"].includes(progress.phase)) return;
          const prev = last;
          last = progress;
          render({});
          if (["planning", "solving", "draining"].includes(progress.phase) &&
              (prev?.round !== progress.round || prev.jobs !== progress.jobs || prev.phase !== progress.phase)) {
            send({ type: "progress", phase: progress.phase, round: progress.round, completed: progress.completed,
              total: progress.total, jobs: progress.jobs, active: progress.active });
          }
        },
      });
      // Until Hub confirms this grant, there is no transferable recommendation.
      const readout = env.studyReadout(computed, language);
      const design = computed.winners.length ? env.exportWinner(computed) : undefined;
      const receipt = closed || outage ? undefined : await new Promise(resolve => {
        const timer = host.setTimeout(() => settle?.(), 5000);
        settle = value => {
          host.clearTimeout(timer);
          settle = undefined;
          resolve(value);
        };
        send({ type: "end", phase: computed.progress.phase, reason: computed.progress.reason,
          jobs: computed.progress.jobs, feasible: computed.winners.length > 0, record: { ...computed, readout }, design });
      });
      if (!receipt) send({ type: "leaving" });
      admit();
      const record = settleBeamRecord(computed, receipt, signal.aborted);
      last = record.progress;
      render({ record, error: !receipt || outage ? "disconnected" : undefined });
    } catch {
      const reason = signal.aborted ? "stopped" : "runtime";
      render({ error: reason });
      send({ type: "end", phase: signal.aborted ? "stopped" : "failed", reason, jobs: 0 });
    } finally {
      host.clearInterval(pulse);
      port.close();
    }
  }
  host.addEventListener("message", receive);
  host.addEventListener("pagehide", leave);
  return leave;
}
