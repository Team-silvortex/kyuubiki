import type { WorkflowGraphDefinition as Graph, WorkflowGraphJobResult as Result } from "@/lib/api/workflow-types";
import type { JobEnvelope } from "@/lib/api/fem-shared";
import { isWorkflowJobStatusContractValid, resolveWorkflowRunPollDisposition } from "@/lib/api/job-status";
import type { WorkbenchWorkflowBackendService } from "@/lib/workbench/workflow-backend-service-core";
import { executionGraph } from "@/lib/workbench/workflow-executable";
import type { MigrationPreview } from "./definition";
import { parameterValue } from "./model";
import { compareRegression } from "./regression";

export type TrialSide = "before" | "after" | "reference";
export type Receipt = { side: TrialSide; id?: string; status: "pending" | "completed" | "failed" | "unconfirmed"; message?: string };
export type Trial = {
  receipts: Receipt[];
  comparison?: ReturnType<typeof compareRegression>;
  reference?: boolean;
};
export type Service = Pick<WorkbenchWorkflowBackendService, "submitWorkflow" | "fetchJob">;

export { trialInputs, validInput, inputContract } from "@/lib/workbench/workflow-regression";
import { trialInputs, validInput, inputContract } from "@/lib/workbench/workflow-regression";

// Never normalize the original run. Only a separate diagnostic graph may borrow
// explicitly reviewed type conversions, with all old edges and operators intact.
export function convertedReference(item: MigrationPreview) {
  const graph = structuredClone(executionGraph(item.before));
  const changes: string[] = [];
  for (const instance of item.instances) {
    const group = item.before.editor_subgraphs?.find((g) => g.id === instance.id);
    for (const value of instance.values) {
      if (value.mode !== "convert") continue;
      const parameter = group?.parameters.find((p) => p.name === value.source);
      if (!parameter || value.after === undefined || parameterValue(graph, parameter) !== value.before) throw Error("parameter");
      let parent = graph.nodes.find((n) => n.id === parameter.node)!.config!;
      for (const key of parameter.path.slice(0, -1)) parent = parent[key] as Record<string, unknown>;
      parent[parameter.path.at(-1)!] = value.after;
      changes.push(parameter.node + "." + parameter.path.join(".") + ": " +
        JSON.stringify(value.before) + " → " + JSON.stringify(value.after));
    }
  }
  return { graph, changes };
}

export async function runTrial(
  service: Service, item: MigrationPreview, inputs: Record<string, unknown>,
  current: () => boolean, update: (trial: Trial) => void,
  options: { reference?: boolean; timeoutMs?: number; pollMs?: number; jobIds?: Set<string>;
    inspectPair?: (a: Result, b: Result) => void } = {},
): Promise<Trial> {
  const required = trialInputs(item.before);
  if (inputContract(item.before) !== inputContract(item.after) ||
    required.length !== Object.keys(inputs).length || required.some((id) => !Object.hasOwn(inputs, id) || !validInput(inputs[id])))
    throw Error("inputs");
  const snapshot = structuredClone(inputs);
  const receipts: Receipt[] = [];
  const jobIds = options.jobIds ?? new Set<string>();
  const reference = options.reference ? convertedReference(item) : null;
  if (reference && !reference.changes.length) throw Error("parameter");
  const baseline = reference?.graph ?? item.before;
  const progress = (): Trial => ({ receipts: receipts.slice(), reference: Boolean(reference) });
  const check = () => { if (!current()) throw Error("interrupted"); };

  async function run(side: TrialSide, graph: Graph): Promise<Result | null> {
    check();
    const index = receipts.length;
    function emit(receipt: Omit<Receipt, "side">) {
      receipts[index] = { side, ...receipt };
      update(progress());
    }
    emit({ status: "pending" });
    check(); // Publishing the pending row can hand control back to the operator.
    let id: string | undefined;
    try {
      const deadline = Date.now() + (options.timeoutMs ?? 120000);
      const submitted = await service.submitWorkflow({ graph, workflowId: graph.id, inputArtifacts: structuredClone(snapshot),
        responseOptions: { include_artifacts: true, include_node_runs: false, include_branch_decisions: true,
          include_dataset_lineage: false, include_artifact_lineage: false } });
      const received = submitted?.job?.job_id;
      if (typeof received !== "string" || !/^[A-Za-z0-9_-]{1,256}$/.test(received) || jobIds.has(received))
        throw Error("receipt");
      jobIds.add(received);
      id = received;
      emit({ id, status: "pending" });
      for (;;) {
        check();
        if (Date.now() >= deadline) throw Error("timeout");
        const { job, result }: JobEnvelope<Result> = await service.fetchJob<Result>(id);
        check();
        if (job.job_id !== id || !isWorkflowJobStatusContractValid({ status: job.status,
          progress: job.progress, statusDetail: job.status_detail })) throw Error("receipt");
        const state = resolveWorkflowRunPollDisposition(job.status, job.status_detail, result?.workflow_id === graph.id);
        if (state === "failure") {
          emit({ id, status: "failed", message: (job.message || job.status).slice(0, 1024) });
          if (job.status === "cancelled") throw Error("interrupted");
          return null;
        }
        if (state === "completed" && result && Array.isArray(result.completed_nodes)) {
          emit({ id, status: "completed" });
          return result;
        }
        if (state !== "continue") throw Error("receipt");
        await new Promise((resolve) => setTimeout(resolve, options.pollMs ?? 350));
      }
    } catch (error) {
      if (receipts[index].status === "pending") emit({ id, status: "unconfirmed", message: String(error).slice(0, 512) });
      throw error;
    }
  }

  const before = await run(reference ? "reference" : "before", baseline);
  const after = await run("after", item.after);
  check();
  const trial = progress();
  if (before && after) {
    if (options.inspectPair && !reference) options.inspectPair(before, after);
    else trial.comparison = compareRegression(baseline, item.after, before, after);
  }
  update(trial);
  return trial;
}
