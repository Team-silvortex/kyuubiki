import type { installGuiAutomation } from "../../../../desktop-shared/src/gui-automation";
import { checkedParallelism, type CaseProgress } from "../workbench/load-case-series.ts";
import type { BeamDesignPlan } from "../workbench/beam-design-plan.ts";
import type { WorkbenchScriptSnapshot } from "./workbench-script-runtime-types";
import { caseEvidence, type EvidenceGrant } from "./leselang-case-evidence.ts";
import { casePreviewControls, type PreviewGrant } from "./leselang-case-preview.ts";
import { caseReviewControls, type ReviewGrant } from "./leselang-case-review.ts";

type Host = Pick<ReturnType<typeof installGuiAutomation>["host"], "surface" | "state" | "invoke">;
type Grant =
  | { action: "compare"; maxParallel: number }
  | { action: "resume"; runId: string; maxParallel: number }
  | { action: "stop"; runId: string }
  | { action: "observe"; runId: string; name?: string };

export type LoadCaseGrant =
  | EvidenceGrant
  | PreviewGrant
  | ReviewGrant
  | (Grant & { scope?: "cases" })
  | { scope: "design"; action: "compare"; maxParallel: number; plan: BeamDesignPlan }
  | ({ scope: "design" } & Exclude<Grant, { action: "compare" }>);

export async function createLoadCaseControls(host: Host, grant: LoadCaseGrant, valid=()=>true) {
  if (!grant || typeof grant !== "object") throw new Error("load_case:invalid_grant");
  if (grant.action === "preview") return casePreviewControls(host, grant, valid);
  if (grant.action === "review") return caseReviewControls(host, grant, valid);
  const design = grant.scope === "design";
  if ((!design && grant.scope !== undefined && grant.scope !== "cases") ||
      ("plan" in grant && (!design || grant.action !== "compare"))) {
    throw new Error("load_case:invalid_grant");
  }
  const read = () => (host.state() as WorkbenchScriptSnapshot)[design ? "beamDesignBatch" : "loadCaseBatch"];
  const captured = read();
  if (host.surface !== "workbench" || !captured) throw new Error("load_case:unsupported_study");
  const action = grant.action;
  if (action !== "compare" && action !== "observe" && action !== "stop" && action !== "resume" && action !== "evidence")
    throw new Error("load_case:invalid_grant");
  const startsRun = action === "compare" || action === "resume";
  const maxParallel = startsRun ? checkedParallelism(grant.maxParallel) : undefined;
  const { contextId } = captured;
  let runId = captured.runId;
  if (action !== "compare" && (!runId || grant.runId !== runId)) throw new Error("load_case:stale_run");
  let consumed = false;
  function current() {
    const now = read();
    if (now?.contextId !== contextId) throw new Error("load_case:stale_model");
    if (now.runId !== runId) throw new Error("load_case:stale_run");
    return now;
  }
  if (action === "evidence") {
    const requested = { ...grant };
    if (typeof requested.name !== "string" || !requested.name.trim() ||
        (requested.scope === "design" ? typeof requested.designId !== "string" || !requested.designId.trim() ||
          !["nominal","adverse"].includes(requested.scenario) : "designId" in requested || "scenario" in requested))
      throw Error("load_case:invalid_grant");
    const total = captured.total;
    function settled() {
      const snapshot = current();
      if (snapshot.status !== "completed" || snapshot.active || snapshot.completed !== total ||
          snapshot.total !== total) throw Error("load_case:report_not_ready");
      return snapshot.total;
    }
    settled();
    const result = await host.invoke(design ? "state/beamDesignReport" : "state/loadCaseReport", { contextId, runId }) as
      { report: Parameters<typeof caseEvidence>[1] };
    const value = JSON.stringify(caseEvidence(requested, result.report, settled()));
    if (new TextEncoder().encode(value).length > 4096) throw Error("load_case:report_too_large");
    return { case_report: { read() {
      settled();
      return { role: "text_field", title: "Verified case result", value, enabled: true, editable: false, clicks: 0 };
    } } };
  }
  let plan: BeamDesignPlan | undefined;
  let preflight: object | undefined;
  if (design && grant.action === "compare") {
    const reply = await host.invoke("state/planBeamDesignSweep", { contextId, runId, plan: grant.plan }) as
      { plan: BeamDesignPlan; jobs: number; designs: number };
    current();
    plan = structuredClone(reply.plan);
    preflight = { jobs: reply.jobs, designs: reply.designs,
      ...(plan.uncertainty && { uncertainty: plan.uncertainty, objective: "min_upper_mass" }) };
  }
  // A single named row fits the bridge even for large batches. Never pass the solver input or fields.
  let row: CaseProgress["rows"][number] | undefined;
  if (action === "observe" && grant.name !== undefined) {
    if (design) throw new Error("load_case:invalid_grant");
    const name = grant.name;
    const { progress } = await host.invoke("state/listLoadCases", { contextId, runId }) as { progress: CaseProgress };
    current();
    if (progress.runId !== runId || progress.contextId !== contextId) throw new Error("load_case:stale_run");
    row = progress.rows.find(item => item.name === name);
    if (!row) throw new Error("load_case:row_unavailable");
  }
  const case_report = { read() {
    const state = current();
    if (design && state.status === "completed" && !("selection" in state && state.selection)) {
      throw new Error("load_case:report_not_ready");
    }
    const value = JSON.stringify({ ...state, row, ...(preflight && { preflight }) });
    if (new TextEncoder().encode(value).length > 4096) throw new Error("load_case:report_too_large");
    return { role: "text_field", title: "Load case batch", value, enabled: true, editable: false, clicks: 0 };
  } };
  if (action === "observe") return { case_report };
  function enabled() {
    if (consumed) return false;
    const now = current();
    if (action === "resume") return now.status === "stopped";
    return action === "stop" ? now.status === "running" :
      (design ? !!plan : now.total > 0 && "missing" in now && !now.missing) && now.status !== "running" && now.status !== "stopping";
  }
  // The button identifies the original grant. Publishing a new run ID on the button
  // after commit would make the bridge reject an already dispatched click as stale.
  const request = JSON.stringify({ contextId, runId, maxParallel, plan });
  if (new TextEncoder().encode(request).length > 4096) throw new Error("load_case:report_too_large");
  const button = {
    read: () => ({ role: "button", title: action === "stop" ? "Stop dispatch" :
      action === "resume" ? "Solve remaining cases" : "Compare saved load cases",
      value: request, enabled: enabled(), editable: false, clicks: Number(consumed) }),
    async click(context: { commit(mutation: () => void): void }) {
      let reply: Promise<unknown> | undefined;
      context.commit(() => {
        if (!enabled()) throw new Error("load_case:unavailable");
        consumed = true;
        // Only start observation here: a remote solve can outlast the GUI operation budget.
        const command = design
          ? (action === "resume" ? "state/resumeBeamDesignSweep" : "state/runBeamDesignSweep")
          : (action === "resume" ? "state/resumeLoadCases" : "state/compareLoadCases");
        reply = startsRun
          ? host.invoke(command, { contextId, runId, maxParallel, wait: false, ...(plan && { plan }) })
          : host.invoke(design ? "state/stopBeamDesignSweep" : "state/stopLoadCases", { contextId, runId });
      });
      const { progress } = await reply as { progress: CaseProgress };
      if (progress.contextId !== contextId || !progress.runId ||
          (startsRun ? progress.runId === runId : progress.runId !== runId) ||
          (action === "resume" && progress.resumedFrom !== runId)) {
        throw new Error("load_case:stale_run");
      }
      runId = progress.runId;
      current();
    },
  };
  if (action === "resume") return { case_report, resume_cases: button };
  return action === "compare" ? { case_report, compare_cases: button } : { case_report, stop_cases: button };
}
