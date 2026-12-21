import { beamDecision, beamMission, beamMissionMessages, BeamProposalError, checkedFeedback, readStudyFailure, validRounds } from "./shared/beam-mission.js";
import { studyFailureText } from "./shared/beam-study-diagnostics.js";
import { ModelRequestError, requestModelContent } from "./hub-model-protocol.js";
import { localServices } from "./hub-runtime-snapshot.js";
import { missionLabels } from "./hub-research-copy.js";

const origin = "http://127.0.0.1:3000";

// The only native mutation in this grant is starting a known stopped local stack.
// Missing, partial, remote, or contradictory reports are not permission to restart.
async function bounded(action, timeout, signal) {
  let timer, abort;
  try {
    if (signal?.aborted) return;
    return await Promise.race([action(), new Promise(resolve => {
      abort = () => resolve(undefined);
      timer = setTimeout(abort, timeout);
      signal?.addEventListener("abort", abort, { once: true });
      if (signal?.aborted) abort();
    })]);
  } finally {
    clearTimeout(timer);
    if (abort) signal?.removeEventListener("abort", abort);
  }
}

export async function prepareResearchRuntime({ read, start, allowStart, signal, readMs = 12_000, startMs = 90_000 }) {
  let started = false;
  for (let pass = 0; pass < 12; pass++) {
    if (signal.aborted) return false;
    const report = await bounded(read, readMs, signal);
    const local = localServices(report);
    const summary = report?.summary;
    if (signal.aborted || summary?.deployment_mode !== "local" || !local.counts?.total) return false;
    if (local.ready && summary.frontend_status === "running" && summary.orchestrator_status === "running" &&
        local.counts.active > 0) return true;
    if (local.status === "stopped" && allowStart && !started && local.services.every(s => s.status === "stopped")) {
      started = true;
      // A submitted native start isn't cancellable. Wait for its own receipt but
      // never submit another start or accept a late receipt after the deadline.
      if ((await bounded(start, startMs))?.status !== "completed") return false;
    } else if (local.status !== "starting" && !(started && ["partial", "stopped"].includes(local.status))) {
      return false;
    }
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  return false;
}

class StudyPlanError extends Error {
  constructor(code, protocol, status, providerCode) {
    super("beam_mission:decision");
    this.failure = readStudyFailure({ code, protocol, status, providerCode });
  }
}

// The model never supplies a destination, native command, task budget or credentials.
// The Workbench can supply numeric observations, not arbitrary messages for the provider.
export function createBeamAdvisor({ connection, goal, rounds, isCurrent, signal, request = requestModelContent, record, timeoutMs = 115_000 }) {
  const history = [];
  let issued = 0;
  let active = false;
  const valid = () => !signal.aborted && isCurrent();
  return async ({ round, feedback }) => {
    if (!validRounds(rounds) || active || !valid() || round !== issued + 1 || round > rounds ||
        (round === 1 && feedback !== undefined)) throw Error("beam_mission:scope");
    if (round > 1) history.push(checkedFeedback(feedback));
    const messages = beamMissionMessages(goal, rounds, history);
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal.addEventListener("abort", abort, { once: true });
    const timer = setTimeout(abort, timeoutMs);
    active = true;
    issued++;
    let tokens, status, requestId;
    const at = performance.now();
    try {
      const content = await request({ ...connection, messages, signal: controller.signal,
        onResponse: (value, id) => { status = value; requestId = id; }, onUsage: value => { tokens = value; } });
      if (!valid() || controller.signal.aborted) throw Error("beam_mission:stale");
      return beamDecision(content, round > 1);
    } catch (error) {
      if (!valid()) throw Error("beam_mission:stale");
      const code = status >= 300 ? "http" : controller.signal.aborted ? "timeout" :
        error instanceof ModelRequestError || error instanceof BeamProposalError ? error.code : "decision";
      throw new StudyPlanError(code, connection.protocol, status,
        error instanceof ModelRequestError ? error.providerCode : undefined);
    } finally {
      active = false;
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      record?.({ round, ms: Math.round(performance.now() - at), tokens, status, requestId });
    }
  };
}

// Data, not a save request. Only Hub may offer a native chooser, and only
// after a matching receipt. An interrupted run may export evidence, not a winner.
export function studyDocuments(data, usage, language, failure) {
  const { record, design, jobs, phase, reason, feasible } = data;
  if (!record && phase !== "done" && !design && jobs === 0) return;
  if (record?.format !== beamMission.protocol || record.sample !== "cantilever-load-sweep" ||
      record.progress?.jobs !== jobs || record.progress.phase !== phase || record.progress.reason !== reason ||
      !Array.isArray(record.winners) || !Array.isArray(record.batches) ||
      (record.winners.length > 0) !== feasible || feasible !== (typeof design === "string") ||
      (feasible && (phase !== "done" || design.length > 65_536 || !record.winners.every(d => d?.passed === true)))) {
    throw Error("study:invalid_documents");
  }
  const readout = { ...record.readout, spec: missionLabels(language).spec };
  const modelFailure = phase === "failed" && reason === "proposal" ? readStudyFailure(failure) : undefined;
  if (modelFailure) {
    const { title, action, evidence } = studyFailureText(modelFailure, language);
    readout.title = title;
    readout.notes = [evidence, action];
  }
  const report = JSON.stringify({ ...record, readout, modelCalls: usage, modelFailure }, null, 2);
  if (report.length > 2_097_152) throw Error("study:large_report");
  return { report, design: feasible ? design : undefined };
}

export function startResearchSession({ frame, language, rounds, signal, decide, progress, usage = [] }) {
  if (!validRounds(rounds)) throw Error("beam_mission:limit");
  return new Promise(resolve => {
    let port, closed = false, stopTimer, calls = 0, pending = false, issue = null;
    let contact = 0, checked = 0;
    const start = Date.now();
    const channel = new MessageChannel();
    const type = beamMission.protocol;
    function finish(phase, reason, jobs = checked, feasible = false, documents, failure) {
      if (closed) return;
      closed = true;
      clearInterval(heartbeat);
      clearTimeout(stopTimer);
      signal.removeEventListener("abort", stop);
      window.removeEventListener("message", connect);
      // This is the only commit point: if Stop won the race the child must
      // discard its prospective winner, even with all solver receipts in hand.
      port?.postMessage({ type: "settled", phase, jobs, usage, failure });
      channel.port1.close();
      if (!port) channel.port2.close();
      resolve({ phase, reason, jobs, feasible, documents, failure, requestId: failure && usage.at(-1)?.requestId });
    }
    function stop() {
      if (closed || stopTimer) return;
      if (!port) { finish("stopped", "stopped"); return; }
      port.postMessage({ type: "stop" });
      stopTimer = setTimeout(() => finish("failed", "disconnected"), 80_000);
    }
    function fail() {
      port?.postMessage({ type: "stop" });
      finish("failed", "disconnected", checked);
    }
    const count = value => Number.isInteger(value) && value >= 0 && value <= rounds * beamMission.jobsPerRound;
    const expired = now => now < start || now > start + (port ? beamMission.lifetimeMs : 25_000) ||
      (port && !stopTimer && now - contact > 45_000);
    async function receive({ data }) {
      if (closed) return;
      if (expired(Date.now())) return fail();
      if (data?.type === "leaving") return fail();
      if (data?.type === "pong") { contact = Date.now(); return; }
      if (data?.type === "end") {
        if (!count(data.jobs) || data.jobs < checked || !["done", "failed", "stopped"].includes(data.phase)) return fail();
        if (signal.aborted && data.phase === "done") return finish("stopped", "stopped", data.jobs);
        if (data.phase === "done" && (!calls || pending || !data.jobs || issue ||
            data.jobs !== checked || data.jobs > calls * beamMission.jobsPerRound ||
            !["finish", "budget", "repeated"].includes(data.reason))) return fail();
        try {
          const failure = data.phase === "failed" && data.reason === "proposal" ? issue : undefined;
          const documents = studyDocuments(data, usage, language, failure);
          return finish(data.phase, data.reason, data.jobs, data.feasible === true, documents, failure);
        } catch {
          return fail();
        }
      }
      if (signal.aborted) return;
      if (data?.type === "progress") {
        if (!validRounds(data.round) || data.round > rounds || !count(data.completed) || !count(data.total) ||
            !["planning", "solving", "draining"].includes(data.phase) ||
            data.total > beamMission.jobsPerRound || data.completed > data.total ||
            !count(data.jobs) || data.jobs < checked || data.jobs > calls * beamMission.jobsPerRound ||
            !count(data.active) || data.active > beamMission.lanes) return fail();
        checked = data.jobs;
        progress(data);
        return;
      }
      if (data?.type !== "next" || pending || issue || data.round !== calls + 1 || calls >= rounds) return fail();
      pending = true;
      calls++;
      let choice;
      try {
        choice = await decide({ round: calls, feedback: data.feedback });
      } catch (error) {
        if (closed || signal.aborted) return;
        if (!(error instanceof StudyPlanError) || !error.failure) return fail();
        issue = error.failure;
      } finally {
        pending = false;
      }
      if (closed || signal.aborted) return;
      if (expired(Date.now())) return fail();
      port.postMessage({ type: "choice", round: calls, choice });
    }
    const probe = () => frame.contentWindow?.postMessage({ type, operation: "probe" }, origin);
    function connect(event) {
      if (closed || port || signal.aborted || event.origin !== origin || event.source !== frame.contentWindow ||
          event.data?.type !== type || event.data?.operation !== "ready") return;
      if (expired(Date.now())) return fail();
      port = channel.port1;
      contact = Date.now();
      port.onmessage = receive;
      port.onmessageerror = fail;
      frame.contentWindow.postMessage({ type, operation: "begin", rounds, language }, origin, [channel.port2]);
    }
    let lastPulse = 0;
    const heartbeat = setInterval(() => {
      const now = Date.now();
      if (expired(now)) return fail();
      if (!port) probe();
      else if (now - lastPulse >= 3000) {
        lastPulse = now;
        port.postMessage({ type: "pulse" });
      }
    }, 250);
    if (signal.aborted) { stop(); return; }
    signal.addEventListener("abort", stop, { once: true });
    window.addEventListener("message", connect);
    frame.src = origin + beamMission.path;
  });
}
