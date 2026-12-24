import { beamApprovalActive, beamMission, validRounds } from "../../../../desktop-shared/src/beam-mission.ts";
import {
  confirmBeamRecommendation, missionSample, runBeamMission, settleBeamRecord,
  type BeamJobReadback, type BeamMissionRecord, type MissionProgress,
} from "../workbench/beam-mission-run.ts";
import type { WithCaseSolver } from "../workbench/load-case-series.ts";
import { listenForStudyGrant } from "./study-frame-grant.ts";

export type MissionViewer = {
  language: string;
  rounds: number;
  progress?: MissionProgress;
  checkingJob?: boolean;
  record?: BeamMissionRecord;
  error?: string;
};

type Environment = {
  sample: unknown;
  check(signal: AbortSignal): Promise<void>;
  readWinner(record: BeamMissionRecord, sample: unknown, signal: AbortSignal): Promise<BeamJobReadback>;
  solver(admit: () => boolean): WithCaseSolver;
  render(state: MissionViewer): void;
  studyReadout(record: BeamMissionRecord, language: string): object;
  exportWinner(record: BeamMissionRecord): string;
};

// A fresh, single-use port is the task identity. No commands on the general
// project-selection channel, and no ambient access to the editor or its secrets.
export function mountBeamMission(host: Window, env: Environment) {
  if (host.parent === host) return () => {};
  let owned: MessagePort | undefined;
  let closed = false;
  const controller = new AbortController();
  const { signal } = controller;
  let settle: ((value?: unknown) => void) | undefined;
  const leave = () => {
    if (closed) return;
    closed = true;
    detachGrant();
    settle?.();
    owned?.postMessage({ type: "leaving" });
    controller.abort();
    owned?.close();
    host.removeEventListener("pagehide", leave);
  };
  const detachGrant = listenForStudyGrant(host, beamMission.protocol, { verifyWinner: true, compactReview: true },
    (port, grant) => {
      owned = port;
      const language = typeof grant.language === "string" ? grant.language.slice(0, 12) : "en";
      const { approvedAt } = grant;
      if (!validRounds(grant.rounds) || !beamApprovalActive(approvedAt)) return leave();
      void operate(port, grant.rounds, language, grant.stratified === true, grant.compactReview === true, approvedAt);
    });
  async function operate(port: MessagePort, rounds: number, language: string, stratified: boolean, compactReview: boolean,
    approvedAt: number) {
    const start = Date.now();
    let contact = start;
    let outage = false;
    const admit = () => {
      const now = Date.now();
      if (!signal.aborted && (now - contact > 45_000 || now < start || !beamApprovalActive(approvedAt, now))) {
        outage = true;
        controller.abort();
      }
      return !signal.aborted;
    };
    const pulse = host.setInterval(admit, 5000);
    let waiting: { round: number; resolve(value: unknown): void } | undefined;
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
      const sweep = await runBeamMission({
        model, rounds, signal, stratified, compactReview, withSolver: env.solver(admit),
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
      const computed = await confirmBeamRecommendation(sweep, () => {
        render({ checkingJob: true });
        return env.readWinner(sweep, env.sample, signal);
      }, admit);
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
      if (last.phase === "done" && (receipt as {confirmStudy?: boolean})?.confirmStudy === true)
        send({ type: "committed", phase: "done" });
    } catch {
      const reason = signal.aborted ? "stopped" : "runtime";
      render({ error: reason });
      send({ type: "end", phase: signal.aborted ? "stopped" : "failed", reason, jobs: 0 });
    } finally {
      host.clearInterval(pulse);
      host.removeEventListener("pagehide", leave);
      owned = undefined;
      port.close();
    }
  }
  host.addEventListener("pagehide", leave);
  return leave;
}
