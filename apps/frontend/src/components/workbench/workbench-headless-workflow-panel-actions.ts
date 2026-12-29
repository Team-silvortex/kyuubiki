import type { HeadlessWorkflowExecutionBatch } from "@/lib/scripting/workbench-headless-workflow-export";
import { buildHeadlessAgentDispatchPlan } from "@/lib/scripting/workbench-headless-agent-dispatch";
import {
  buildHeadlessOrchestraHandoffEnvelope,
  type HeadlessOrchestraHandoffEnvelope,
} from "@/lib/scripting/workbench-headless-orchestra-handoff";
import type { WorkbenchHeadlessWorkflowBackendService } from "@/lib/workbench/headless-workflow-backend-service-core";

type AgentReader = Pick<WorkbenchHeadlessWorkflowBackendService, "fetchProtocolAgents" | "captureAuthority">;
type HandoffReader = AgentReader & Pick<WorkbenchHeadlessWorkflowBackendService, "readControl">;

function checkCurrent(current: () => boolean) {
  if (!current()) throw Error("Headless backend changed. Review submitted work before continuing.");
}

export async function buildHeadlessAgentDispatchPlanFromBackend(input: {
  batch: HeadlessWorkflowExecutionBatch;
  backendService: AgentReader;
}) {
  const current = input.backendService.captureAuthority();
  checkCurrent(current);
  const payload = await input.backendService.fetchProtocolAgents();
  checkCurrent(current);
  return buildHeadlessAgentDispatchPlan({ batch: input.batch, protocolAgents: payload.agents });
}

export async function buildHeadlessOrchestraHandoffFromBackend(input: {
  backendService: HandoffReader;
  batch: HeadlessWorkflowExecutionBatch;
}) {
  return prepareHandoff(input.batch, input.backendService, input.backendService.captureAuthority());
}

async function prepareHandoff(batch: HeadlessWorkflowExecutionBatch, service: HandoffReader, current: () => boolean) {
  checkCurrent(current);
  const payload = await service.fetchProtocolAgents();
  checkCurrent(current);
  return buildHeadlessOrchestraHandoffEnvelope({
    ...service.readControl(),
    batch,
    protocolAgents: payload.agents,
  });
}

export async function submitHeadlessOrchestraHandoffFromBackend(input: {
  backendService: HandoffReader & Pick<WorkbenchHeadlessWorkflowBackendService, "submitHandoff">;
  batch: HeadlessWorkflowExecutionBatch;
  signal?: AbortSignal;
}) {
  const service = input.backendService;
  const authorized = service.captureAuthority();
  const current = () => !input.signal?.aborted && authorized();
  const handoff = await prepareHandoff(input.batch, service, current);
  checkCurrent(current);
  const receipt = await service.submitHandoff(handoff);
  checkCurrent(current);
  if (!receipt.accepted || !receipt.handoff_id?.trim() || receipt.workflow_id !== handoff.workflow_id) {
    throw Error("Handoff is unconfirmed. Review handoff history before continuing.");
  }
  return { handoff, receipt };
}

export function describeHeadlessHandoffReceiptForLog(receipt: unknown) {
  return `[handoff] ${JSON.stringify(receipt)}`;
}

export type BuiltHeadlessOrchestraHandoff = HeadlessOrchestraHandoffEnvelope;
