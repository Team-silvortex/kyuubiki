// Opt-in integration only. Python and Elixir run real SDK jobs. The policy
// evaluator for their independently read results is Workbench, not a port.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import type { WorkflowGraphJobResult as Result } from "../../src/lib/api/workflow-types.ts";
import { evaluateGate, type regressionSuite } from "../../src/lib/workbench/workflow-regression.ts";
import type { RegressionReport } from "../../src/components/workbench/workflow/subgraph/gate-run.ts";

type Suite = ReturnType<typeof regressionSuite>;
type Receipt = { id: string; index: number; name: string; workflow_id: string; side: string; status: string };
const root = fileURLToPath(new URL("../../../../", import.meta.url));
const base = (port: string) => "http://127.0.0.1:" + port;
const program = "tests/integration/portable-gate-receipts";

export function invokeSdk(language: "rust" | "python" | "elixir", suite: Suite, port: string, expected = 0) {
  assert.match(port, /^\d{4,5}$/);
  assert.ok(+port > 1024 && +port < 65536 && ![3000, 4000, 5001, 5002].includes(+port));
  const lib = "sdks/elixir/_build/test/lib";
  const [file, ...args] = {
    python: ["python3", "-B", "-s", program + ".py", port],
    elixir: ["elixir", "--erl", "+S 2:2", "-pa", lib + "/jason/ebin", "-pa", lib + "/kyuubiki_sdk/ebin",
      program + ".exs", port],
    rust: ["sdks/rust/target/debug/examples/workflow_gate", base(port), "-"],
  }[language];
  return new Promise<string>((resolve, reject) => {
    const child = execFile(file, args, {
      cwd: root, timeout: 60_000, encoding: "utf8",
      env: { NODE_ENV: "test", PATH: process.env.PATH, LANG: "en_US.UTF-8", PYTHONPATH: root + "sdks/python" },
    }, (error, stdout, stderr) => {
      if ((error?.code ?? 0) !== expected) {
        reject(new Error(language + ": " + (error?.message ?? "unexpected success") + " " + stderr.slice(-1000)));
      } else if (expected === 1 && (stdout.trim() || !/job_identity|unexpected job receipt/.test(stderr))) {
        reject(new Error(language + ": wrong indeterminate outcome: " + stderr.slice(-512)));
      } else resolve(stdout);
    });
    child.stdin!.on("error", reject).end(JSON.stringify(suite));
  });
}

async function get(port: string, path: string) {
  const response = await fetch(base(port) + "/api/v1/" + path, {
    signal: AbortSignal.timeout(8000), redirect: "error",
  });
  assert.equal(response.status, 200, path);
  return response.json();
}

function flatten(report: RegressionReport): Receipt[] {
  return report.rows.flatMap(({ index, name, workflow_id, receipts }) => receipts.map((r) => ({
    index, name, workflow_id, side: r.side, id: r.id!, status: r.status,
  })));
}

async function readback(port: string, receipt: Receipt): Promise<Result | null> {
  assert.match(receipt.id, /^[A-Za-z0-9_-]{1,256}$/);
  const { job, result } = await get(port, "jobs/" + receipt.id);
  assert.equal(job.job_id, receipt.id);
  assert.equal(job.status, receipt.status);
  if (job.status === "failed") return null;
  assert.equal(job.status, "completed");
  const saved = await get(port, "results/" + receipt.id);
  assert.equal(saved.job_id, receipt.id);
  assert.equal(saved.result.workflow_id, receipt.workflow_id);
  assert.deepEqual(saved.result, result);
  return result;
}

// This fixture ramps once or twice. Only the first thin path is edited.
// Derive both terminal loads from the submitted case, not from the solver's output.
function checkLoadRamp(result: Result, suite: Suite, receipt: Receipt) {
  assert.ok(receipt.side === "before" || receipt.side === "after");
  const graph = suite.workflows[receipt.index][receipt.side];
  const start = suite.program.cases.find(c => c.name === receipt.name)!.inputs.start as Record<string, number>;
  const { area, length, youngs_modulus: modulus, tip_force: load } = start;
  const rules = graph.nodes.find(n => n.id === "narrow")!.config!.rules as { scale: number }[];
  const firstForce = 2 * load * (receipt.side === "before" ? 1 : 1.1);
  const firstArea = area * rules[0].scale;
  const repeat = firstForce * length / (firstArea * modulus) < 3e-7;
  const path = (result.branch_decisions ?? []).map(b => [b.node_id, b.predicate_result]);
  assert.deepEqual(path.sort(), repeat ? [["target", false], ["target__r2", true]] : [["target", true]]);
  const pair = result.artifacts?.["reached.pair"] as Record<string, unknown>;
  assert.equal(pair?.summary_source_count, 2);
  for (const side of ["thin", "thick"]) {
    const force = repeat ? 4 * load : side === "thin" ? firstForce : 2 * load;
    const section = side === "thick" ? area : repeat ? area * 0.5 : firstArea;
    const tip = force * length / (section * modulus);
    const saved = pair[side + "_input"] as Record<string, number>;
    const close = (name: string, actual: unknown, expected: number) =>
      assert.ok(typeof actual === "number" && Math.abs(actual / expected - 1) < 1e-10,
        receipt.id + " " + side + " " + name + ": " + actual + " vs " + expected);
    close("load", saved.tip_force, force);
    close("area", saved.area, section);
    close("tip", pair[side + "_tip_displacement"], tip);
    close("stress", pair[side + "_max_stress"], force / section);
    close("reaction", pair[side + "_reaction_force"], -force);
    close("energy", pair[side + "_total_strain_energy"], force * tip / 2);
  }
}

function observed(result: Result | null) {
  if (!result) return null;
  return {
    completed: [...result.completed_nodes].sort(), skipped: [...result.skipped_nodes ?? []].sort(),
    branches: (result.branch_decisions ?? []).map(({ node_id, chosen_output, predicate_result }) =>
      [node_id, chosen_output, predicate_result]).sort(),
    pair: result.artifacts?.["reached.pair"],
  };
}

export async function compareSavedJobs(port: string, suite: Suite, wb: RegressionReport,
  rust: RegressionReport, jobs: Set<string>) {
  const receipts = { workbench: flatten(wb), rust: flatten(rust),
    python: JSON.parse(await invokeSdk("python", suite, port)) as Receipt[],
    elixir: JSON.parse(await invokeSdk("elixir", suite, port)) as Receipt[] };
  const observations: ReturnType<typeof observed>[][] = [];
  for (const [name, rows] of Object.entries(receipts)) {
    assert.equal(rows.length, wb.rows.length * 2);
    for (const [i, row] of rows.entries()) {
      assert.deepEqual({ ...row, id: "" }, { ...receipts.workbench[i], id: "" });
      if (name === "python" || name === "elixir") {
        assert.ok(!jobs.has(row.id), "SDK must supply distinct receipts");
        jobs.add(row.id);
      }
    }
    const trace = [];
    for (const [i, row] of wb.rows.entries()) {
      const pair = suite.workflows[row.index];
      const left = await readback(port, rows[2 * i]);
      const right = await readback(port, rows[2 * i + 1]);
      if (left) checkLoadRamp(left, suite, rows[2 * i]);
      if (right) checkLoadRamp(right, suite, rows[2 * i + 1]);
      const checks = left && right ? evaluateGate(suite.program, pair.before, pair.after, left, right) : [];
      assert.deepEqual(checks, row.checks, name + " " + row.name);
      assert.equal(row.state, checks.length && checks.every(c => c.pass) ? "passed" : "blocked");
      trace.push([observed(left), observed(right)]);
    }
    if (name === "workbench") observations.push(...trace);
    else assert.deepEqual(trace, observations, name + " physical/branch readback");
  }
  console.log("portable-receipts " + JSON.stringify({ report: wb, observations,
    ids: Object.fromEntries(Object.entries(receipts).map(([name, rows]) => [name, rows.map(r => r.id)])) }));
}

// Forward a single real synthetic graph. For the first status read only, return
// a different completed job from the same suite. No other writes are permitted.
export async function staleReceipt(port: string, suite: Suite, previous: string,
  client: (testPort: string) => Promise<void>) {
  let id = "", reads = 0, posts = 0, error: unknown;
  assert.match(previous, /^[A-Za-z0-9_-]{1,256}$/);
  const server = createServer(async (req, res) => {
    try {
      let reply;
      if (req.method === "POST") {
        assert.equal(++posts, 1);
        assert.equal(req.url, "/api/v1/workflows/graph/jobs");
        let body = "";
        for await (const data of req.setEncoding("utf8")) {
          body += data;
          assert.ok(body.length < 512_000);
        }
        const sent = JSON.parse(body);
        assert.deepEqual(sent.graph, suite.workflows[0].before);
        assert.deepEqual(sent.input_artifacts, suite.program.cases[0].inputs);
        const upstream = await fetch(base(port) + req.url, {
          method: "POST", headers: { "Content-Type": "application/json" }, body,
          redirect: "error", signal: AbortSignal.timeout(8000),
        });
        assert.equal(upstream.status, 202);
        reply = await upstream.json();
        id = reply.job.job_id;
        assert.match(id, /^[A-Za-z0-9_-]{1,256}$/);
        assert.notEqual(id, previous);
        res.statusCode = 202;
      } else {
        assert.equal(req.method, "GET");
        assert.equal(++reads, 1);
        const suffix = req.url?.endsWith("/status") ? "/status" : "";
        assert.ok(id);
        assert.equal(req.url, "/api/v1/jobs/" + id + suffix);
        reply = await get(port, "jobs/" + previous + suffix);
        assert.equal(reply.job.job_id, previous);
        assert.equal(reply.job.status, "completed");
      }
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(reply));
    } catch (e) {
      error ??= e;
      res.writeHead(409).end();
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    assert.ok(address && typeof address === "object");
    await client(String(address.port));
    assert.deepEqual([posts, reads], [1, 1]);
  } finally {
    server.close();
    server.closeAllConnections();
    if (error) throw error;
  }

  // An interrupted client is not a cancelled job. Reconcile by read only.
  for (let i = 0; i < 100; i++) {
    const { job } = await get(port, "jobs/" + id + "/status");
    assert.equal(job.job_id, id);
    if (job.status === "completed") break;
    assert.ok(!["failed", "cancelled"].includes(job.status));
    await delay(100);
  }
  const result = await readback(port, { id, index: 0, name: suite.program.cases[0].name,
    workflow_id: suite.workflows[0].before.id, side: "before", status: "completed" });
  assert.ok(result?.completed_nodes.length);
  return { id, previous, posts, reads, outcome: "indeterminate", reconciled: "completed" };
}
