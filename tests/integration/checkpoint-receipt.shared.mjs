import { createHash } from "node:crypto";

const sha = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");

// Match the library wire format. Call this on the original write, before
// substituting any bad receipt fields in a fault-injection test.
export function checkpointReply(operation, parent, requestId, entry) {
  const key = sha([operation, parent, requestId]);
  return { ...entry, write_identity: sha(["checkpoint-origin/v1", key,
    entry.project_id, entry.model_id, entry.version_id, entry.status]) };
}
