import type { MigrationPreview } from "./asset-storage";
import { gatePreflight, evaluateGate, type GateProgram, type Check } from "@/lib/workbench/workflow-regression";
import { runTrial, type Receipt, type Service } from "./trial";

export type GateRow = {
  index: number; name: string; receipts: Receipt[]; checks: Check[];
  state: "pending" | "passed" | "blocked" | "stopped";
};

function snapshot(items: MigrationPreview[], program: GateProgram) {
  return JSON.stringify([program, items.map(({ before, after }) => [before, after])]);
}

// Approvals are deliberately not portable: only the reviewed, live batch can use one.
const runs = new WeakMap<MigrationPreview[], { stamp: string; current: () => boolean; passed: boolean }>();

export function gatePassed(items: MigrationPreview[], program: GateProgram) {
  const run = runs.get(items);
  return !!run?.passed && run.current() && run.stamp === snapshot(items, program);
}

export type RegressionReport = {
  schema_version: "kyuubiki.workflow-regression-report/v1";
  program: GateProgram; passed: boolean;
  rows: (GateRow & { workflow_id: string })[];
};

export async function runGate(service: Service, items: MigrationPreview[], program: GateProgram,
  current: () => boolean, publish: (row: GateRow) => void, pollMs?: number,
  report?: (result: RegressionReport) => void) {
  runs.delete(items);
  gatePreflight(items, program);
  const run = { stamp: snapshot(items, program), current, passed: false };
  runs.set(items, run);
  const owns = () => runs.get(items) === run && current();
  const jobs = new Set<string>();
  let passed = true;
  const policy = structuredClone(program);
  const rows: RegressionReport["rows"] = [];
  for (const [index, item] of items.entries()) {
    for (const c of policy.cases) {
      if (!owns()) throw Error("interrupted");
      const row: GateRow = { index, name: c.name, receipts: [], state: "pending", checks: [] };
      try {
        await runTrial(service, item, c.inputs, owns, (trial) => {
          row.receipts = trial.receipts;
          publish({ ...row });
        }, { pollMs, inspectPair(a, b) {
          row.checks = evaluateGate(policy, item.before, item.after, a, b);
        } });
        if (!owns()) throw Error("interrupted");
        for (const receipt of row.receipts) {
          if (!receipt.id || jobs.has(receipt.id)) throw Error("receipt");
          jobs.add(receipt.id);
        }
        const ok = row.receipts.length === 2 && row.receipts.every((r) => r.status === "completed") &&
          row.checks.length > 0 && row.checks.every((check) => check.pass);
        row.state = ok ? "passed" : "blocked";
        rows.push({ ...row, workflow_id: item.before.id,
          receipts: row.receipts.map(({ side, status, id }) => ({ side, status, id })) });
        passed &&= ok;
        publish({ ...row });
      } catch (error) {
        publish({ ...row, state: "stopped" });
        throw error;
      }
    }
  }
  if (!owns() || run.stamp !== snapshot(items, program)) throw Error("interrupted");
  report?.({ schema_version: "kyuubiki.workflow-regression-report/v1", program: policy, passed, rows });
  run.passed = passed && owns() && run.stamp === snapshot(items, program);
  return run.passed;
}
