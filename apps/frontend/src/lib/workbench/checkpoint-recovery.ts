import { checkpointDigest, validateCheckpointIntent, type CheckpointIntent, type CheckpointRecoveryJournal } from "./checkpoint-journal.ts";
import type { CheckpointLookupReceipt, CheckpointReceipt, ModelVersionRecord } from "../api/project-types.ts";
import type { WorkbenchOperationResult } from "./operation-result.ts";
import { captureCheckpointAuthority, type CheckpointAuthorityOptions } from "./checkpoint-authority.ts";

export type CheckpointVersionGuard = (version: ModelVersionRecord) => void | Promise<void>;
export type CheckpointVersionOpener = (id: string, validate: CheckpointVersionGuard) => Promise<WorkbenchOperationResult>;
type RecoveryOpener = (id: string, validate: CheckpointVersionGuard,
  owner: Readonly<Pick<ModelVersionRecord, "project_id" | "model_id">>) => Promise<WorkbenchOperationResult>;

function reservationIdentity(intent: CheckpointIntent) {
  return JSON.stringify(["checkpoint-recovery/v1", intent.scope, intent.operation,
    intent.parentId, intent.key, intent.requestId, intent.createdAt]);
}

export function createCheckpointRecovery(options: CheckpointAuthorityOptions & {
  journal: CheckpointRecoveryJournal;
  scope: () => string;
  lookup: (operation: "model" | "version", parent: string, requestId: string) => Promise<{ checkpoint: CheckpointLookupReceipt }>;
}) {
  type Context = ReturnType<typeof captureCheckpointAuthority>;
  async function listInScope(ctx: Context) {
    const hash = await checkpointDigest(ctx.scope);
    ctx.check();
    const entries = (await options.journal.list()).map(entry => ({ ...validateCheckpointIntent(entry) }));
    ctx.check();
    // The internal retry slot is content-addressed. A later, independent Save As
    // can reuse it. Give the editor and scripts a reference to one reservation,
    // stable across relaunches but unusable against another occupant of the slot.
    const visible = entries.filter(entry => entry.scope === hash)
      .sort((a, b) => a.createdAt - b.createdAt || a.key.localeCompare(b.key));
    const bindings = await Promise.all(visible.map(async intent => ({
      intent,
      reference: await checkpointDigest(reservationIdentity(intent)),
    })));
    ctx.check();
    return bindings;
  }
  // Other renderers can retire the reservation during a remote read without
  // changing this window's project or authority. Never adopt a new occupant.
  async function requirePending(intent: CheckpointIntent, ctx: Context) {
    ctx.check();
    const current = (await options.journal.list()).map(validateCheckpointIntent)
      .find(entry => entry.key === intent.key);
    ctx.check();
    if (!current || reservationIdentity(current) !== reservationIdentity(intent)) {
      throw new Error("checkpoint:pending_not_found");
    }
  }
  async function lookup(key: string, ctx: Context) {
    if (typeof key !== "string" || !/^[a-f0-9]{64}$/.test(key)) throw new Error("checkpoint:invalid_recovery_key");
    const intent = (await listInScope(ctx)).find(entry => entry.reference === key)?.intent;
    if (!intent) throw new Error("checkpoint:pending_not_found");
    ctx.check();
    const response = await options.lookup(intent.operation, intent.parentId, intent.requestId);
    await requirePending(intent, ctx);
    ctx.check();
    const receipt = validateReceipt(response?.checkpoint, intent);
    if (receipt.status !== "unknown") {
      // A local pin alone cannot detect a wrong first response. Check the
      // write-time identity against this reservation before learning any ID.
      const origin = response.checkpoint.write_identity;
      if (typeof origin !== "string" || !/^[a-f0-9]{64}$/.test(origin)) {
        throw new Error("checkpoint:receipt_unverified");
      }
      const requestKey = await checkpointDigest(JSON.stringify([intent.operation, intent.parentId, intent.requestId]));
      const expected = await checkpointDigest(JSON.stringify(["checkpoint-origin/v1", requestKey,
        receipt.project_id, receipt.model_id, receipt.version_id, receipt.status]));
      ctx.check();
      if (origin !== expected) throw new Error("checkpoint:receipt_mismatch");

      // A saved version can be deleted, but a request cannot move to another version.
      const digest = await checkpointDigest(JSON.stringify(["checkpoint-receipt/v1", key,
        receipt.project_id, receipt.model_id, receipt.version_id]));
      ctx.check();
      await options.journal.bindReceipt(intent, digest, ctx.check);
      ctx.check();
    }
    return { intent, receipt };
  }
  return {
    async list() {
      const ctx = captureCheckpointAuthority(options);
      const bindings = await listInScope(ctx);
      ctx.check();
      return bindings.map(({ intent, reference }) => ({ ...intent, key: reference }));
    },
    check: async (key: string) => {
      const ctx = captureCheckpointAuthority(options), { receipt } = await lookup(key, ctx);
      ctx.check(); return receipt;
    },
    async acknowledge(key: string) {
      const ctx = captureCheckpointAuthority(options);
      const { intent, receipt } = await lookup(key, ctx);
      if (receipt.status === "unknown") throw new Error("checkpoint:commit_unconfirmed");
      ctx.check();
      await options.journal.remove(intent.key, intent.requestId, ctx.check);
      ctx.check();
      return receipt;
    },
    async open(key: string, openVersion: RecoveryOpener) {
      const ctx = captureCheckpointAuthority(options);
      const { intent, receipt } = await lookup(key, ctx);
      if (receipt.status !== "committed") throw new Error(`checkpoint:${receipt.status === "deleted" ? "result_deleted" : "commit_unconfirmed"}`);
      ctx.check();
      // Validate again after the version fetch, before the workspace is changed.
      const result = await openVersion(receipt.version_id, (version) => {
        ctx.check();
        if (!validId(version?.version_id) || !validId(version.model_id) || !validId(version.project_id)) {
          throw new Error("checkpoint:invalid_response");
        }
        if (version.version_id !== receipt.version_id || version.model_id !== receipt.model_id || version.project_id !== receipt.project_id) {
          throw new Error("checkpoint:receipt_mismatch");
        }
        return requirePending(intent, ctx);
      }, { project_id: receipt.project_id, model_id: receipt.model_id });
      if (!result.ok) throw result.error;
      ctx.check();
      return receipt;
    },
  };
}

function validId(id: unknown): id is string {
  return typeof id === "string" && id.length > 0 && id.length <= 128;
}

function validateReceipt(value: unknown, intent: CheckpointIntent): CheckpointReceipt {
  if (value && typeof value === "object") {
    const receipt = value as Record<string, unknown>;
    if (receipt.status === "unknown") return { status: "unknown" };
    if ((receipt.status === "committed" || receipt.status === "deleted")
        && validId(receipt.project_id) && validId(receipt.model_id) && validId(receipt.version_id)) {
      if ((intent.operation === "model" ? receipt.project_id : receipt.model_id) !== intent.parentId) {
        throw new Error("checkpoint:receipt_mismatch");
      }
      return { status: receipt.status, project_id: receipt.project_id, model_id: receipt.model_id, version_id: receipt.version_id };
    }
  }
  throw new Error("checkpoint:invalid_response");
}

export type CheckpointRecovery = ReturnType<typeof createCheckpointRecovery>;
