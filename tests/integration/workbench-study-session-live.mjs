// Real browser controls, independent SDK process, Orchestra SQLite and two
// native Agents. The two phases share only their test database and JSON files.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { ROOT } from "./desktop-shell-regression.shared.mjs";
import { launchStudyBrowser } from "./hub-research.shared.mjs";
import { withStudyRestart } from "./hub-research-live.shared.mjs";

const evidence = process.env.DEV_EVIDENCE_DIR || path.join(ROOT, "outputs");
await mkdir(evidence, { recursive: true });
const out = await mkdtemp(path.join(evidence, "study-session-"));
console.log("Evidence:", out);
const save = (name, data) => writeFile(path.join(out, name), JSON.stringify(data, null, 2) + "\n",
  { flag: "wx", mode: 0o600 });
const load = async name => JSON.parse(await readFile(path.join(out, name), "utf8"));
const source = async name => JSON.parse(await readFile(path.join(ROOT, name), "utf8"));
const sdk = path.join(ROOT, "sdks/rust/target/debug/examples/study_session" + (process.platform === "win32" ? ".exe" : ""));
const base = "/api/v1/study-sessions";

async function request(api, route, body, status = body ? 202 : 200) {
  const response = await fetch(api + route, { redirect: "error", signal: AbortSignal.timeout(15000),
    ...(body && { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } }) });
  const data = await response.json();
  assert.equal(response.status, status, route + " " + response.status + ": " + JSON.stringify(data).slice(0, 350));
  return data;
}

async function cases(api) {
  const { workflow } = await request(api, "/api/v1/workflows/catalog/workflow.heat-to-thermo-quad-2d");
  const heat = await source("apps/frontend/public/models/heat-plane-quad-2d.json");
  const ramp = await source("sdks/rust/fixtures/load-ramp.workflow.json");
  const tutorial = structuredClone(ramp);
  const entries = await request(api, "/api/v1/operators");
  const operators = new Set(workflow.graph.nodes.map(n => n.operator_id).filter(Boolean));
  await save("typed-ports.json", entries.operators.filter(op => operators.has(op.id))
    .map(({ id, origin, kind, inputs, outputs }) => ({ id, origin, kind, inputs, outputs })));
  for (const node of workflow.graph.nodes.filter(n =>
    n.id === "bridge_temperature" || n.id === "validate_bridge_temperature")) {
    node.config.contract.transform.reference_temperature = 20;
  }
  // Pin the two halves to different real processes, including repeated rounds.
  for (const node of workflow.graph.nodes.filter(n => n.kind === "solve")) {
    node.placement_tags = [node.id === "solve_heat" ? "owned-live-owner" : "owned-live-peer"];
  }
  for (const node of ramp.graph.nodes.filter(n => n.kind === "solve")) {
    node.placement_tags = [node.id.startsWith("thin") ? "owned-live-owner" : "owned-live-peer"];
  }
  return [
    { name: "thermal", first: 2, second: 3, flow: { graph: workflow.graph, input_artifacts: { heat_model: heat } } },
    { name: "ramp", first: 5, second: 13, flow: ramp },
    { name: "tutorial", first: 5, second: 13, flow: tutorial },
  ];
}

async function advance(api, filename, stop) {
  const input = await readFile(path.join(out, filename));
  return new Promise((resolve, reject) => {
    const child = execFile(sdk, ["--advance", new URL(api).port, String(stop)],
      { timeout: 75000, maxBuffer: 2 ** 21, env: { PATH: process.env.PATH } },
      (err, stdout, stderr) => {
        if (err || stderr) return reject(err ?? Error(stderr));
        try { resolve(JSON.parse(stdout)); } catch (e) { reject(e); }
      });
    child.stdin.on("error", reject);
    child.stdin.end(input);
  });
}

function delta(before, after) {
  return after.map((agent, i) => {
    assert.equal(agent.id, before[i].id);
    assert.equal(agent.instance, before[i].instance);
    assert.ok(agent.starts >= before[i].starts);
    return agent.starts - before[i].starts;
  });
}

async function workbench(frontend, name, fn, builderFile = null) {
  const browser = await launchStudyBrowser();
  const traffic = [], errors = [];
  const page = await browser.newPage({ viewport: { width: 1440, height: 940 }, serviceWorkers: "block" });
  page.setDefaultTimeout(10000);
  page.on("pageerror", e => errors.push(e.message));
  page.on("response", response => {
    const route = new URL(response.url()).pathname;
    if (route.startsWith("/api/")) traffic.push([response.request().method(), route, response.status()]);
  });
  const panel = page.locator("[data-study-session]");
  const writes = () => traffic.filter(([m, r]) => m !== "GET" && m !== "OPTIONS" && r !== "/api/v1/security-events");
  async function open(filename) {
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), panel.locator("[data-session-import]").click()]);
    await chooser.setFiles(path.resolve(out, filename));
  }
  async function download(selector, filename) {
    const event = page.waitForEvent("download");
    await panel.locator(selector).click();
    const file = await event;
    await file.saveAs(path.join(out, filename));
    await file.delete();
    return load(filename);
  }
  async function wait(phase) {
    const target = panel.locator('[data-session-phase="' + phase + '"][aria-busy=false]');
    const stopped = panel.locator('[data-session-phase="failed"], [data-session-phase="recovery_blocked"]');
    await target.or(panel.getByRole("alert")).or(stopped).first().waitFor({ state: "visible", timeout: 30000 });
    assert.ok(await target.count(), (await panel.innerText()).slice(-350));
  }
  async function submit(kind, stop) {
    await panel.locator("[data-session-stop]").fill(String(stop));
    await panel.locator('[data-session-submit="' + kind + '"]').click();
  }
  async function visit() {
    await page.goto(frontend + "/?newProject=blank", { waitUntil: "networkidle" });
    if (builderFile) {
      await page.locator('[aria-label="workbench-rail:workflow"]').click();
      await page.locator('[data-workflow-surface-tab="builder"]').click();
      const tools = page.locator('[data-workflow-builder-tools="secondary"]');
      await tools.locator("summary").click();
      const [file] = await Promise.all([page.waitForEvent("filechooser"),
        tools.getByRole("menuitem", { name: "Import Graph JSON", exact: true }).click()]);
      await file.setFiles(path.join(out, builderFile));
      await page.locator('[data-workbench-alert-id="workflow-builder-import-success"]').waitFor();
      if (await panel.locator("[data-session-draft]").isDisabled()) {
        await tools.locator("summary").click();
        const [download] = await Promise.all([page.waitForEvent("download"),
          tools.getByRole("menuitem", { name: /Export Graph/i }).click()]);
        await download.saveAs(path.join(out, name + "-rejected-graph.json"));
        await page.locator('[data-workflow-builder-stage-target="validation"]').click();
        await save(name + "-issues.json", await page.locator("[data-workflow-builder-shell]").innerText());
        throw Error("Builder rejected the imported draft before submission");
      }
    } else {
      await page.locator('[aria-label="workbench-rail:system"]').click();
      await page.locator('[data-workbench-system-surface-tab="settings"]').click();
      await page.locator('[data-workbench-system-settings-page="scripts"]').click();
      await page.locator('[data-workbench-pwdt-page="headless"]').click();
    }
    await panel.locator(":scope > summary").click();
  }
  try {
    await visit();
    const value = await fn({ open, wait, submit, download, panel, writes, traffic, page, visit });
    assert.deepEqual(errors, []);
    await panel.scrollIntoViewIfNeeded();
    await panel.screenshot({ path: path.join(out, name + ".png") });
    if (process.env.KYUUBIKI_STUDY_SESSION_DOCS === "1" && ["thermal-parked", "ramp-finished"].includes(name)) {
      await panel.screenshot({ path: path.join(ROOT, "docs/assets/screenshots/workbench-session-" + name + ".png") });
    }
    return value;
  } catch (e) {
    const id = await panel.locator("[data-session-id]").inputValue({ timeout: 300 }).catch(() => "");
    if (/^[0-9a-f]{32}$/.test(id)) {
      const job = await request(frontend, "/api/v1/jobs/" + id).catch(() => null);
      if (job) {
        console.error(id, job.job.status, job.job.message);
        await save(name + "-diagnostic.json", job);
      }
    }
    await page.screenshot({ path: path.join(out, name + "-failure.png") }).catch(() => {});
    console.error(name, traffic.slice(-8), errors, (await panel.allInnerTexts()).join().slice(-380));
    throw e;
  } finally {
    await save(name + "-traffic.json", traffic);
    await browser.close();
  }
}

// A foreground editor may have checked the old revision just before the SDK
// takes over. Delay its one real POST, not the server or the SDK's reply.
async function raceReceiver(frontend, api, file, first, stop) {
  return workbench(frontend, "racing-receiver", async ui => {
    await ui.open(file);
    await ui.wait("paused");
    const path = base + "/" + first.session_id + "/advance";
    let accepted, failure, reviewed;
    await ui.page.route("**" + path, async route => {
      reviewed = route.request().postDataJSON().expected_revision;
      try {
        accepted = await advance(api, file, stop);
      } catch (error) {
        failure = error;
        return route.abort();
      }
      await route.continue();
    }, { times: 1 });
    await ui.submit("advance", first.total_nodes);
    const alert = ui.panel.getByRole("alert");
    await alert.waitFor({ timeout: 20000 });
    if (failure) throw failure;
    assert.equal(reviewed, first.revision);
    assert.deepEqual(ui.writes(), [["POST", path, 409]]);
    assert.match(await alert.innerText(), /session or project changed/i);
    assert.equal(await ui.panel.locator("[data-session-submit]").count(), 0);
    assert.equal(await ui.panel.locator("[data-session-id]").inputValue(), first.session_id);
    await ui.panel.locator("[data-session-refresh]").click();
    await ui.wait("paused");
    const next = await ui.download("[data-session-export]", "racing-receiver-reconciled.json");
    assert.deepEqual(next, accepted);
    assert.deepEqual(ui.writes(), [["POST", path, 409]]);
    await save("race.json", { id: first.session_id, reviewed, accepted: accepted.revision,
      rejected: ui.writes(), reconciled: next.revision, nodes: next.receipts.length });
    return accepted;
  });
}

async function firstHalf({ frontend, api, observeAgents, builds }) {
  await save("first-agents.json", builds);
  const transfers = [];
  for (const { name, first, second, flow } of await cases(api)) {
    await save(name + "-input.json", flow);
    const before = await observeAgents();
    const file = name + "-workbench.json";
    const draft = name === "tutorial" ? null : name + "-draft.json";
    if (draft) await save(draft, { format: "kyuubiki.workflow-draft-bundle", version: 1, exported_at: new Date().toISOString(),
      graph: flow.graph, input_artifact_texts: Object.fromEntries(Object.entries(flow.input_artifacts)
        .map(([key, input]) => [key, JSON.stringify(input)])) });
    const one = await workbench(frontend, name + "-parked", async ui => {
      if (draft) await ui.panel.locator("[data-session-draft]").click();
      else await ui.open(path.join(ROOT, "sdks/rust/fixtures/load-ramp.workflow.json"));
      await ui.wait("draft");
      assert.deepEqual(ui.writes(), []);
      const [posting] = await Promise.all([ui.page.waitForRequest(
        r => r.method() === "POST" && new URL(r.url()).pathname === base), ui.submit("start", first)]);
      const submitted = posting.postDataJSON();
      assert.deepEqual(submitted.input_artifacts, flow.input_artifacts);
      assert.deepEqual(submitted.graph, flow.graph);
      await ui.wait("paused");
      const snapshot = await ui.download("[data-session-export]", file);
      assert.deepEqual(ui.writes(), [["POST", base, 202]]);
      assert.equal(snapshot.workflow_id, flow.graph.id);
      assert.equal(snapshot.revision, 1);
      assert.equal(snapshot.receipts.length, name === "thermal" ? first : 6);
      return snapshot;
    }, draft);
    const middle = await observeAgents();
    const url = base + "/" + one.session_id;
    assert.deepEqual(await request(api, url), one);
    const two = name === "ramp"
      ? await raceReceiver(frontend, api, file, one, second)
      : await advance(api, file, second);
    await save(name + "-sdk.json", two);
    assert.deepEqual(await request(api, url), two);
    assert.equal(two.revision, 2);
    assert.equal(two.envelope_sha256, one.envelope_sha256);
    assert.equal(two.phase, "paused");
    assert.equal(two.receipts.length, name === "thermal" ? second : 14);
    assert.deepEqual(two.receipts.slice(0, one.receipts.length), one.receipts);
    const after = await observeAgents();
    // Neither a stale SDK owner nor a raw stale command may create an execution.
    await assert.rejects(advance(api, file, second), /stale receipt/);
    await request(api, url + "/advance", { schema_version: one.schema_version, expected_revision: 1,
      envelope_sha256: one.envelope_sha256, controller: "headless", stop_after: one.total_nodes }, 409);
    assert.deepEqual(await request(api, url), two);
    assert.deepEqual(delta(after, await observeAgents()), [0, 0]);
    const record = { name, id: one.session_id, parked: [one.receipts.length, two.receipts.length],
      starts: [delta(before, middle), delta(middle, after)] };
    console.log("Parked", record);
    transfers.push(record);
  }
  await save("before-restart.json", transfers);
  return transfers.map(record => record.name);
}

async function baseline(api, flow) {
  const { job } = await request(api, "/api/v1/workflows/graph/jobs", flow);
  for (let i = 0; i < 200; i++) {
    const state = await request(api, "/api/v1/jobs/" + job.job_id);
    if (state.job.status === "completed") return state;
    assert.ok(!["failed", "cancelled", "paused"].includes(state.job.status), state.job.message);
    await sleep(100);
  }
  throw Error("uninterrupted control did not finish");
}

function verify(three, actual, control, graph) {
  assert.equal(three.phase, "completed");
  assert.equal(three.revision, 3);
  assert.deepEqual(three.segments.map(s => s.controller), ["workbench", "headless", "workbench"]);
  assert.equal(actual.recovery.generation, 3);
  assert.equal(actual.recovery.attempt, 1);
  assert.equal(actual.recovery.envelope_sha256, three.envelope_sha256);
  assert.deepEqual(three.receipts.map(r => r.node_id).sort(), graph.nodes.map(n => n.id).sort());
  assert.deepEqual(three.receipts, actual.node_runs.map(({ node_id, status }) => ({ node_id, status })));
  // Compare the entire trace, including operator identity and consumed/produced
  // artifacts. Only wall-clock duration may differ from an uninterrupted run.
  const trace = result => result.node_runs.map(({ duration_ms, ...run }) => run);
  assert.deepEqual(trace(actual), trace(control));
  for (const key of ["completed_nodes", "skipped_nodes", "failed_nodes", "artifacts", "branch_decisions",
    "artifact_lineage", "dataset_lineage"]) assert.deepEqual(actual[key], control[key], key);
  assert.deepEqual(actual.failed_nodes, []);
  assert.equal(actual.performance.loop_passes, control.performance.loop_passes);
}

async function lostResponses(frontend, api) {
  const posts = [];
  const serverReplies = [];
  let id;
  for (const n of [1, 2]) {
    // A receiver of an external receipt must remember the ID even if it never created this job.
    await workbench(frontend, "reconciled-" + n, async ui => {
      assert.equal(await ui.panel.locator("[data-session-id]").inputValue(), "");
      ui.page.on("request", r => {
        if (r.method() === "POST" && new URL(r.url()).pathname.startsWith(base)) posts.push(new URL(r.url()).pathname);
      });
      await ui.page.route("**/api/v1/study-sessions**", async route => {
        if (route.request().method() !== "POST") return route.continue();
        const reply = await route.fetch({ maxRetries: 0, maxRedirects: 0 });
        serverReplies.push(reply.status());
        await route.abort("failed");
      });
      await ui.open(n === 1 ? "ramp-input.json" : "reconciled-1.json");
      await ui.wait(n === 1 ? "draft" : "paused");
      assert.deepEqual(ui.writes(), []);
      await ui.submit(n === 1 ? "start" : "advance", n);
      await ui.panel.getByRole("alert").waitFor();
      assert.equal(await ui.panel.locator("[data-session-submit]").count(), 0);
      id ??= await ui.panel.locator("[data-session-id]").inputValue();
      assert.match(id, /^[a-f0-9]{32}$/);
      assert.equal(serverReplies[n - 1], 202);
      await ui.visit();
      assert.equal(await ui.panel.locator("[data-session-id]").inputValue(), id);
      assert.equal(await ui.panel.locator("[data-session-submit]").count(), 0);
      await ui.panel.locator("[data-session-refresh]").click();
      await ui.wait("paused");
      const fresh = await ui.download("[data-session-export]", "reconciled-" + n + ".json");
      assert.equal(fresh.revision, n);
      assert.equal(fresh.receipts.length, n);
      assert.deepEqual(fresh, await request(api, base + "/" + id));
      if (n === 2) {
        await request(api, "/api/v1/jobs/" + id + "/cancel", {}, 200);
        await ui.panel.locator("[data-session-refresh]").click();
        await ui.wait("cancelled");
        assert.equal(await ui.panel.locator("[data-session-submit]").count(), 0);
      }
    });
  }
  assert.deepEqual(posts, [base, base + "/" + id + "/advance"]);
  assert.deepEqual(serverReplies, [202, 202]);
  return { id, posts, serverReplies, freshReceiver: true, final: "cancelled" };
}

async function unavailable(frontend, api) {
  const input = await load("thermal-input.json");
  input.graph.nodes.find(n => n.id === "solve_heat").placement_tags = ["unavailable-in-this-test"];
  await save("unavailable.json", input);
  return workbench(frontend, "unavailable", async ui => {
    await ui.open("unavailable.json");
    await ui.wait("draft");
    await ui.submit("start", 2);
    const failure = ui.panel.locator('[data-session-failure="no_matching_agent"]');
    await failure.waitFor();
    assert.match(await failure.innerText(), /solve_heat/);
    assert.equal(await ui.panel.locator("[data-session-submit]").count(), 0);
    const id = await ui.panel.locator("[data-session-id]").inputValue();
    const snapshot = await request(api, base + "/" + id);
    assert.equal(snapshot.phase, "failed");
    assert.deepEqual(ui.writes(), [["POST", base, 202]]);
    return { id, message: await failure.innerText() };
  });
}

async function complete({ frontend, api, observeAgents, builds }, names) {
  const transfers = await load("before-restart.json");
  assert.deepEqual(names, transfers.map(t => t.name));
  assert.deepEqual(builds, await load("first-agents.json"));
  const ids = transfers.map(t => t.id);
  const jobs = async () => (await request(api, "/api/v1/jobs")).jobs.map(j => j.job_id).sort();
  assert.deepEqual(await jobs(), [...ids].sort());
  const summary = [];
  const restarted = await observeAgents();
  assert.deepEqual(restarted.map(a => a.starts), [0, 0]);
  for (const { name, id, parked, starts } of transfers) {
    const flow = await load(name + "-input.json");
    const two = await load(name + "-sdk.json");
    const url = base + "/" + id;
    assert.deepEqual(await request(api, url), two);
    const before = await observeAgents();
    const inspect = name === "thermal" ? "extract_summary.summary" : "thin.result";
    let displayed;
    const three = await workbench(frontend, name + "-finished", async ui => {
      await ui.open(name + "-workbench.json");
      await ui.panel.getByRole("alert").waitFor();
      assert.equal(await ui.panel.locator("[data-session-submit]").count(), 0);
      await ui.open(name + "-sdk.json");
      await ui.wait("paused");
      const rows = ui.panel.locator("[data-session-node]");
      assert.equal(await rows.count(), 0);
      await ui.panel.locator("details").last().locator("summary").click();
      await rows.last().waitFor({ state: "attached" });
      assert.deepEqual(await rows.evaluateAll(items => items.map(item => item.dataset.sessionNode)),
        two.receipts.map(row => row.node_id));
      assert.deepEqual(ui.writes(), []);
      await ui.submit("advance", two.total_nodes);
      await ui.wait("completed");
      const published = await ui.download("[data-session-result]", name + "-verified.json");
      const readback = await request(api, "/api/v1/jobs/" + id);
      assert.deepEqual(published.result, readback.result);
      assert.equal(published.job.job_id, id);
      assert.ok(ui.traffic.some(([m, r, s]) => m === "GET" && r === "/api/v1/jobs/" + id && s === 200));
      const receipt = await ui.download("[data-session-export]", name + "-completed.json");
      await ui.panel.locator("[data-session-artifacts] summary").click();
      const selector = ui.panel.locator("[data-session-artifacts] select");
      await selector.selectOption(inspect);
      const fields = ui.panel.locator("[data-session-artifacts] dl > div");
      const field = key => fields.filter({ has: ui.page.getByText(key, { exact: true }) }).locator("dd").innerText();
      displayed = { max_displacement: Number(await field("max_displacement")), max_stress: Number(await field("max_stress")) };
      for (const [key, value] of Object.entries(displayed)) {
        assert.ok(Number.isFinite(value));
        assert.equal(value, readback.result.artifacts[inspect][key]);
      }
      if (name !== "thermal") assert.equal(await ui.panel.locator("[data-session-counts]").innerText(), "Completed: 18 · Skipped: 9");
      await ui.panel.locator("details").first().locator("summary").click();
      assert.deepEqual(ui.writes(), [["POST", url + "/advance", 202]]);
      return receipt;
    });
    assert.deepEqual(await request(api, url), three);
    assert.deepEqual(three.segments.map(s => s.from), [0, ...parked]);
    starts.push(delta(before, await observeAgents()));
    assert.deepEqual(await jobs(), [...ids].sort());
    console.log("Completed", name, three.receipts.length, starts);
    const result = (await load(name + "-verified.json")).result;
    if (name === "thermal") {
      const bridge = result.artifacts["bridge_temperature.thermo_model"];
      assert.deepEqual(bridge.nodes.map(n => n.temperature_delta), [80, 40, 0, 0]);
      const checked = result.artifacts["validate_bridge_temperature.thermo_model"];
      assert.deepEqual(bridge.nodes, checked.nodes);
      assert.equal(checked.bridge_integrity.status, "pass");
    }
    const atControl = await observeAgents();
    const original = await baseline(api, flow);
    ids.push(original.job.job_id);
    await save(name + "-uninterrupted.json", original);
    verify(three, result, original.result, flow.graph);
    const controlStarts = delta(atControl, await observeAgents());
    const combined = starts.reduce((a, b) => a.map((n, i) => n + b[i]), [0, 0]);
    if (name === "tutorial") {
      // The documented file deliberately makes no placement promises.
      assert.deepEqual(starts.map(([a, b]) => a + b), [2, 2, 0]);
      assert.equal(combined[0] + combined[1], controlStarts[0] + controlStarts[1]);
    } else {
      assert.deepEqual(starts, name === "ramp" ? [[1, 1], [1, 1], [0, 0]] : [[1, 0], [0, 0], [0, 1]]);
      assert.deepEqual(combined, controlStarts);
    }
    summary.push({ name, id, control: original.job.job_id, parked, starts, controlStarts,
      segments: three.segments, loopPasses: result.performance.loop_passes, inspect, displayed,
      nodes: three.total_nodes, completed: result.completed_nodes.length, skipped: result.skipped_nodes,
      failed: result.failed_nodes, sameArtifacts: true, sameLineage: true });
  }
  await save("summary.json", summary);
  console.log(JSON.stringify(summary));
  const start = await observeAgents();
  const lost = await lostResponses(frontend, api);
  const failed = await unavailable(frontend, api);
  const extraStarts = delta(start, await observeAgents());
  assert.deepEqual(extraStarts, [0, 0]);
  assert.deepEqual(await jobs(), [...ids, lost.id, failed.id].sort());
  await save("faults.json", { lost, failed, extraStarts });
  console.log("No extra solves after lost responses or unmatched placement.");
}

await withStudyRestart(firstHalf, complete, {
  requiredSolver: ["solve_bar_1d", "solve_heat_plane_quad_2d", "solve_thermal_plane_quad_2d"],
});
