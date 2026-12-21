import type { installGuiAutomation } from "../../../../desktop-shared/src/gui-automation";
import type { Beam1dJobInput } from "../api/fem-1d";
import type { WorkbenchScriptSnapshot } from "./workbench-script-runtime-types";
import {
  beamDepthEstimate, beamEnd, beamScalar, matchesRectangularBeam, rectangularBeamInput,
  type RectangularBeam,
} from "../models/beam-authoring.ts";
import {
  beamCheckpointSource, beamResultReceipt, reopenBeamCheckpoint, type BeamEditor,
} from "./leselang-beam-checkpoint.ts";
export type { BeamEditor } from "./leselang-beam-checkpoint.ts";

type Host = Pick<ReturnType<typeof installGuiAutomation>["host"], "surface" | "state" | "invoke">;
type Commit = { commit(run: () => void): void };
type Values = Record<string, string>;
const fields = {
  project: ["project_name"], section: ["width_mm", "depth_mm"], geometry: ["span_mm", "modulus_gpa"],
  support: ["end", "fix_y", "fix_rz"], load: ["end", "force_n"],
  save: [], solve: [], result: [], resize: ["depth_mm"],
};
const buttons = {
  project: "create_project", section: "define_section", geometry: "build_beam", support: "apply_support",
  load: "apply_load", save: "save_version", solve: "solve", resize: "change_depth",
};
const stages = ["project", "section", "geometry", "support", "load", "save", "solve", "result",
  "resize", "save", "solve", "result"] as const;
export type BeamStage = typeof stages[number];

function sectionOf(values: Values) {
  return { widthMm: beamScalar(values.width_mm), depthMm: beamScalar(values.depth_mm) };
}

function edit(step: BeamStage, values: Values, current?: RectangularBeam,
  section?: ReturnType<typeof sectionOf>): RectangularBeam {
  if (step === "geometry" && section) return {
    ...section, spanMm: beamScalar(values.span_mm), modulusGPa: beamScalar(values.modulus_gpa),
  };
  if (!current) throw Error("beam:missing_model");
  if (step === "support") {
    if (values.fix_y !== "yes" || values.fix_rz !== "yes") throw Error("beam:full_clamp_required");
    return { ...current, clamp: beamEnd(values.end) };
  }
  if (step === "load") {
    if (beamEnd(values.end) === current.clamp) throw Error("beam:load_on_clamp");
    return { ...current, forceN: beamScalar(values.force_n, true) };
  }
  if (step !== "resize") throw Error("beam:invalid_stage");
  const depthMm = beamScalar(values.depth_mm);
  if (!Number.isInteger(depthMm * 10) || depthMm < 4 || depthMm > 7 || depthMm === current.depthMm) {
    throw Error("beam:expected_changed_depth_4_to_7_step_0.1_mm");
  }
  return { ...current, depthMm };
}

// An explicit, single-project grant for a blank Workbench, never an action dispatcher.
// Only local draft fields are retryable. Once committed, reconcile rather than replay.
export function createBeamAuthoring(host: Host, editor: () => BeamEditor, ownsTarget: () => boolean) {
  return createSession(host, editor, ownsTarget);
}

export async function resumeBeamAuthoring(host: Host, editor: () => BeamEditor, ownsTarget: () => boolean,
  source: string, approvedDigest: string) {
  if (host.surface !== "workbench") throw Error("beam:wrong_surface");
  const restored = await reopenBeamCheckpoint(source, approvedDigest,
    () => host.state() as WorkbenchScriptSnapshot, editor, ownsTarget);
  return createSession(host, editor, ownsTarget, restored).handoff();
}

function createSession(host: Host, editor: () => BeamEditor, ownsTarget: () => boolean,
  restored?: Awaited<ReturnType<typeof reopenBeamCheckpoint>>) {
  const snapshot = () => host.state() as WorkbenchScriptSnapshot;
  function capture() {
    const s = snapshot();
    const { beam, job, result, history } = editor();
    return { project: s.selectedProjectId, model: s.selectedModelId, version: s.selectedVersionId,
      mode: s.frontendRuntimeMode, study: s.studyKind, name: s.loadedModelName, beam, history, result, jobId: job?.job_id };
  }
  const initial = snapshot();
  if (!restored && (host.surface !== "workbench" || initial.frontendRuntimeMode !== "orchestrated_gui" ||
      !initial.projectCatalogLoaded || initial.projectCatalogReadFailed || initial.projectCount !== 0 ||
      initial.selectedProjectId || initial.selectedModelId || initial.selectedVersionId ||
      editor().history.length || editor().job || editor().result || !ownsTarget())) throw Error("beam:blank_workspace_required");

  let prior = capture();
  let name = restored?.name ?? "";
  let section: ReturnType<typeof sectionOf> | undefined;
  let beam: RectangularBeam | undefined = restored?.beam;
  let index = restored ? stages.indexOf("resize") : 0, generation = 0, owner = 0;
  let closed = false, dispatched = false;
  let pending: Promise<void> | undefined;
  let failure: Error | undefined;
  let prepared: { step: BeamStage; values: Values; token: number; proof: string } | undefined;
  let receipt = "";
  let confirmedResult = restored?.text ?? "";
  function current() {
    if (closed || !ownsTarget()) return false;
    const now = capture();
    if (!(Object.keys(prior) as Array<keyof typeof prior>).every(k => now[k] === prior[k])) return false;
    // The editable input is not the solver's input copy. Check both, including
    // the window between accepting a handoff and committing the redesign.
    if (beam && !matchesRectangularBeam(beam, now.beam)) return false;
    return !confirmedResult || dispatched || confirmedResult === resultReceipt();
  }

  // Action completion can precede React publishing the matching snapshot.
  async function published(ok: (next: typeof prior) => boolean) {
    const deadline = performance.now() + 3000;
    do {
      if (closed || !ownsTarget()) throw Error("beam:context_changed");
      const next = capture();
      if (next.mode !== prior.mode || (prior.project && next.project !== prior.project)) throw Error("beam:context_changed");
      if (ok(next)) { prior = next; return; }
      await new Promise(resolve => setTimeout(resolve, 12));
    } while (performance.now() < deadline);
    throw Error("beam:unconfirmed_action");
  }
  async function invoke(action: string, payload?: Values | Beam1dJobInput) {
    const reply = await host.invoke(action, payload) as {ok: boolean; contextChanged?: boolean;
      projectId?: string; modelId?: string; versionId?: string; jobId?: string; status?: string; completion?: string};
    if (!reply?.ok || reply.contextChanged) throw Error("beam:unconfirmed_action");
    return reply;
  }
  function resultReceipt() {
    const { job, result } = editor();
    if (!beam || !job || job.job_id !== prior.jobId || !prior.project || !prior.model || !prior.version) {
      throw Error("beam:job_version_mismatch");
    }
    return beamResultReceipt(prior.project, prior.model, prior.version, beam, { job, result });
  }
  async function apply(step: BeamStage, values: Values) {
    if (restored && prior.version) {
      await restored.checkHead(prior.version);
      if (!current() || (step === "resize" && resultReceipt() !== confirmedResult)) throw Error("beam:context_changed");
    }
    if (step === "project") {
      name = values.project_name;
      const { projectId } = await invoke("project/create", { name });
      await published(n => !!projectId && n.project === projectId && !n.model && !n.version &&
        n.history === prior.history && n.study === prior.study && n.beam === prior.beam && !n.jobId);
    } else if (step === "section") {
      // Four fields plus a submit and readback would exceed the registered
      // host's 16-call limit. Keep dimensions local until the beam is complete.
      section = sectionOf(values);
      receipt = JSON.stringify({ step, projectId: prior.project, section });
      return;
    } else if (step === "save" && beam) {
      const r = await invoke("model/save", { name, material: String(beam.modulusGPa) });
      const model = prior.model || r.modelId;
      await published(n => !!model && n.model === model && !!n.version && n.version !== prior.version &&
        (!prior.model || n.version === r.versionId) && n.beam === prior.beam && n.history === prior.history);
    } else if (step === "solve" && beam && prior.version) {
      const r = await invoke("job/run");
      if (!r.jobId || r.status !== "completed" || r.completion !== "terminal") throw Error("beam:unconfirmed_job");
      await published(n => n.jobId === r.jobId && n.result != null && n.model === prior.model &&
        n.version === prior.version && n.beam === prior.beam && n.history === prior.history);
      resultReceipt();
      return;
    } else {
      const draft = edit(step, values, beam, section);
      await invoke("state/replaceBeamModel", rectangularBeamInput(draft));
      await published(n => n.study === "beam_1d" && n.model === prior.model && n.version === prior.version &&
        !n.jobId && !n.result && matchesRectangularBeam(draft, n.beam));
      beam = draft;
    }
    receipt = JSON.stringify({ step, projectId: prior.project, name, beam,
      ...(step === "save" ? { modelId: prior.model, versionId: prior.version } : {}) });
  }

  function dispatch(step: BeamStage, values: Values) {
    dispatched = true;
    receipt = JSON.stringify({ step, status: "requested", versionId: prior.version });
    pending = apply(step, values).catch(error => {
      failure = error instanceof Error ? error : Error("beam:unconfirmed_action");
    });
  }

  function controls(step: BeamStage) {
    if (!current() || stages[index] !== step || dispatched) throw Error("beam:stale_stage");
    const value = step === "result" ? resultReceipt() : JSON.stringify({ step, status: "ready" });
    const token = ++generation;
    prepared = undefined;
    const values: Values = {};
    const valid = () => token === generation && !dispatched && current();
    const readable = () => {
      if (closed || token !== generation || (!dispatched && !current())) throw Error("beam:stale_stage");
    };
    receipt = value;
    const report = { read() { readable(); return observation(receipt); } };
    if (step === "result") return { receipt: report };
    const inputs = fields[step];
    let used = false;
    const ready = () => !used && valid() && inputs.every(key => !!values[key]);
    const entries = inputs.map(key => [key, {
      read() {
        readable();
        return { role: "text_field", title: key, value: values[key] ?? "",
          enabled: !used, editable: !used, clicks: 0 };
      },
      setText(value: string, ctx: Commit) {
        ctx.commit(() => {
          if (used || !valid() || typeof value !== "string" || !value || value.length > 48 || values[key] !== undefined) {
            throw Error("beam:invalid_field");
          }
          values[key] = value;
        });
      },
    }]);
    const button = buttons[step];
    return { ...Object.fromEntries(entries), receipt: report, [button]: {
      read() {
        readable();
        return { role: "button", title: button, value: step, enabled: ready(), editable: false, clicks: Number(used) };
      },
      async click(ctx: Commit) {
        ctx.commit(() => {
          if (!ready()) throw Error("beam:stale_stage");
          if (step === "project") {
            if (!/^[A-Za-z0-9][A-Za-z0-9 -]{0,47}$/.test(values.project_name) ||
              values.project_name.trim() !== values.project_name) throw Error("beam:project_name");
          } else if (step === "section") sectionOf(values);
          else if (step !== "save" && step !== "solve") edit(step, values, beam, section);
          used = true;
          if (restored) {
            // A cold author might return the click boolean instead of reading
            // the receipt. No editor or backend mutation until the host verifies it.
            const estimate = step === "resize" && beam ?
              beamDepthEstimate(beam, editor().result, beamScalar(values.depth_mm)) : undefined;
            receipt = JSON.stringify({ step, status: "prepared", nonce: crypto.randomUUID(), estimate });
            prepared = { step, values: { ...values }, token, proof: receipt };
          } else dispatch(step, values);
        });
        // A remote solve can outlast an individual GUI action. Await it at the host boundary.
        if (!restored && step !== "solve") {
          await pending;
          if (failure) throw failure;
        }
      },
    } };
  }
  function observation(value: string) {
    return { role: "text_field", title: "Beam receipt", value, enabled: true, editable: false, clicks: 0 };
  }

  type Session = {
    readonly next: BeamStage | null; readonly committed: boolean;
    controls: typeof controls;
    commitPrepared(observed: string): Promise<void>;
    confirm(observed: string): Promise<void>;
    handoff(): {
      controls: { receipt: { read(): ReturnType<typeof observation> } };
      archive(mission: string, chain: string): string;
      accept(observed: string): Session;
      close(): void;
    };
    close(): void;
  };

  function lease(role: "author" | "successor"): Session {
    const id = ++owner;
    const owns = () => !closed && id === owner;
    return {
      controls(step) {
        if (!owns()) throw Error("beam:expired_owner");
        return controls(step);
      },
      get committed() { return owns() && dispatched; },
      get next() { return owns() ? stages[index] ?? null : null; },
      async commitPrepared(observed) {
        const plan = prepared;
        if (!owns() || !plan || plan.token !== generation || dispatched ||
            plan.step !== stages[index] || plan.proof !== observed || !current()) throw Error("beam:stale_plan");
        prepared = undefined;
        dispatch(plan.step, plan.values);
        if (plan.step !== "solve") {
          await pending;
          if (failure) throw failure;
        }
      },
      async confirm(observed) {
        const token = generation;
        if (!owns() || !receipt || (stages[index] !== "result" && !dispatched) || observed !== receipt) {
          throw Error("beam:missing_receipt");
        }
        await pending;
        if (failure) throw failure;
        if (token !== generation || !current() || (stages[index] === "result" && observed !== resultReceipt())) {
          throw Error("beam:stale_receipt");
        }
        confirmedResult = stages[index] === "result" ? observed : "";
        ++generation;
        ++index;
        pending = undefined;
        dispatched = false;
        receipt = "";
      },
      handoff() {
        // Freeze before issuing a read-only grant. Neither the source nor a
        // recorded receipt alone can create or restore a writable session.
        if (role !== "author" || !owns() || stages[index] !== "resize" || !confirmedResult || receipt || pending ||
            dispatched || !current()) throw Error("beam:handoff_not_ready");
        const paused = ++owner;
        ++generation;
        const read = () => {
          if (owner !== paused || !current()) throw Error("beam:stale_handoff");
          return observation(confirmedResult);
        };
        return {
          controls: { receipt: { read } },
          archive: (mission, chain) => beamCheckpointSource(mission, chain, read().value),
          accept(observed) {
            if (read().value !== observed) throw Error("beam:handoff_mismatch");
            return lease("successor");
          },
          close() { if (owner === paused) closed = true; },
        };
      },
      close() { if (owns()) closed = true; },
    };
  }
  return lease("author");
}
