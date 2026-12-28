import { createHash } from "node:crypto";
import type { CheckpointReceipt } from "../../src/lib/api/project-types.ts";
import type { CheckpointIntent } from "../../src/lib/workbench/checkpoint-journal.ts";

const sha = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

export function checkpointReply(
  source: Pick<CheckpointIntent, "operation" | "parentId" | "requestId">,
  record: CheckpointReceipt,
) {
  if (!record || record.status === "unknown") return { checkpoint: record };
  const key = sha([source.operation, source.parentId, source.requestId]);
  return { checkpoint: { ...record, write_identity: sha(["checkpoint-origin/v1", key,
    record.project_id, record.model_id, record.version_id, record.status]) } };
}
