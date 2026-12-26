import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { routeLeselangBridge, runShellLese } from "./leselang-browser-bridge.shared.mjs";
import { describeLeselang, leseWorker } from "./leselang-version.shared.mjs";

const examples = new URL("../../apps/hub-gui/examples/leselang/", import.meta.url);
const sample = name => readFile(new URL(name, examples), "utf8");

// A local opt-in exercise, not a model-selected path or a desktop command.
export async function readStudyCandidate(file) {
  assert.ok(file.endsWith(".lese"), "Select a local .lese source file");
  const info = await stat(file);
  assert.ok(info.isFile() && info.size > 0 && info.size <= 16 * 1024, "Expected a nonempty Lese file of at most 16 KiB");
  return new TextDecoder("utf-8", { fatal: true }).decode(await readFile(file));
}

// The pinned registered worker inventories each control before running source
// and checks it again afterwards. Those transport reads are not script evidence.
function scriptRun({ report, trace }) {
  const names = ["open_study", "study_progress", "study_view"];
  const n = names.length;
  assert.equal(trace[0].op, "gui.list");
  assert.deepEqual([...trace[0].value].sort(), names);
  assert.deepEqual(trace.slice(1, 1 + 2 * n).map(row => row.op),
    names.flatMap(() => ["gui.find", "gui.observe"]));
  assert.deepEqual(trace.slice(-n).map(row => row.op), names.map(() => "gui.observe"));
  return { report, trace: trace.slice(1 + 2 * n, -n) };
}

function verifyRead({ report, trace }, expectedClicks) {
  const clicks = trace.filter(row => row.op === "gui.click");
  assert.deepEqual(clicks.map(row => row.target), Array(expectedClicks).fill("open_study"));
  assert.ok(trace.every(row => ["gui.find", "gui.observe", "gui.click"].includes(row.op)));
  if (expectedClicks) {
    assert.equal(clicks[0].value, true);
    assert.ok(trace.slice(0, trace.indexOf(clicks[0])).some(row =>
      row.op === "gui.observe" && row.target === "open_study" && row.value.enabled));
  }
  const finalReads = expectedClicks ? trace.slice(trace.indexOf(clicks[0]) + 1) : trace;
  const progress = finalReads.findLast(row => row.op === "gui.observe" && row.target === "study_progress");
  assert.ok(progress, "Return a fresh study_progress observation after the last action");
  assert.ok(report.result.type === "string" && report.result.value === progress.value.value,
    "Return the observed study_progress value unchanged");
  return JSON.parse(report.result.value);
}

export function verifyStudyCandidate(result, expectedClicks) {
  return verifyRead(scriptRun(result), expectedClicks);
}

// Independent read from a fresh VM. No navigation or provider configuration.
export async function observeStudyProgress(page) {
  const root = process.env.KYUUBIKI_LESELANG_ROOT;
  const { revision } = await describeLeselang(root);
  const dist = path.resolve(root, "packages/javascript/dist");
  const { createNodeAgentTransport } = await import(pathToFileURL(path.join(dist, "node/index.js")));
  const endpoint = { window: "hub", epoch: randomUUID() };
  const bridge = await routeLeselangBridge(page, page.url(), dist);
  const carrier = createNodeAgentTransport({ executable: leseWorker(root), catalog: raw => raw });
  try {
    const result = await runShellLese({ page, carrier, endpoint, sdk: bridge.sdk,
      program: await sample("observe-study.lese"), profile: "study-read" });
    return { revision, snapshot: verifyStudyCandidate(result, 0) };
  } finally {
    await carrier.close(endpoint);
    await bridge.close();
  }
}

// Use different VM sessions, not a cached control or an old click counter.
// Only the review dialog is exposed. The browser runs the desktop test shell.
export async function checkStudyAuthoring(t, { browser, carrier, dist, hubUrl }) {
  const page = await browser.newPage();
  const endpoint = { window: "hub", epoch: randomUUID() };
  t.after(async () => {
    await carrier.close(endpoint);
    await page.close();
  });
  const { sdk } = await routeLeselangBridge(page, hubUrl, dist);
  await page.goto(hubUrl, { waitUntil: "networkidle" });
  const room = page.locator("#mission-room");
  const close = () => page.locator("#mission-hide").click();
  const run = async (program, profile, afterClick) =>
    scriptRun(await runShellLese({ page, carrier, endpoint, sdk, program, profile, afterClick }));
  const open = await sample("open-study.lese");
  const read = await sample("observe-study.lese");
  const primer = await sample("study-primer.lese");

  async function checkPrimer(value) {
    const { report, trace } = await run(primer, "study-read");
    assert.deepEqual(report.result, { type: "string", value });
    assert.deepEqual(trace.map(r => r.op), ["gui.find", "gui.observe"]);
    assert.equal(trace[1].target, "study_view");
    assert.equal(await room.isVisible(), value === "open");
  }

  await t.test("read-only grant has no handler, setup or navigation authority", async () => {
    const shape = await page.evaluate(async () => {
      const app = await import("./app.js");
      const controls = app.createHubLeselangSessionControls("study-read");
      return Object.fromEntries(Object.entries(controls).map(([name, control]) => [name, Object.keys(control)]));
    });
    assert.deepEqual(shape, { open_study: ["read"], study_view: ["read"], study_progress: ["read"] });
    await assert.rejects(runShellLese({ page, carrier, endpoint, sdk, program: open,
      profile: "study-read", modelProfile: {} }), /cannot configure a model/);
    const denied = await run(open, "study-read");
    assert.equal(denied.report.result.value, false);
    assert.equal(denied.trace.some(r => r.op === "gui.click"), false);
    const ignoreDisabled = `fn main() = bind(b: gui.find(name: "open_study"), body:
      bind(s: gui.observe(target: b), body:
        gui.click(target: b, expected_revision: field(value: s, name: "revision"))))`;
    await assert.rejects(run(ignoreDisabled, "study-read"), /control is disabled/);
    assert.equal(await room.isVisible(), false);
  });
  await t.test("returning an accurate constant is not evidence of reading the control", async () => {
    const idle = (await run(read, "study-read")).report.result.value;
    const fake = await run("fn main() = " + JSON.stringify(idle), "study-read");
    assert.equal(fake.report.result.value, idle);
    assert.throws(() => verifyRead(fake, 0), /fresh study_progress/);
  });

  // A prepared pair and a single authored source have the same observable contract.
  async function prepared(profile, afterClick) {
    const action = await run(open, profile, afterClick);
    const state = await run(read, "study-read");
    return { report: state.report, trace: [...action.trace, ...state.trace] };
  }
  async function exercise(execute) {
    async function check(profile, { clicks = 0, visible = false, afterClick } = {}) {
      const state = verifyRead(await execute(profile, afterClick), clicks);
      assert.equal(await room.isVisible(), visible);
      assert.deepEqual(state, {
        visible, phase: visible ? "connection" : "idle", jobs: 0, round: 0, feasible: null,
      });
      assert.equal(await page.locator("#mission-stage iframe").count(), 0);
    }
    await check("study-read");
    await checkPrimer("closed");
    await check("study", { clicks: 1, visible: true });
    await checkPrimer("open");
    await check("study", { visible: true });
    await check("study-read", { visible: true });
    await close();
    await check("study-read");
    await check("study", { clicks: 1, afterClick: close });
    await check("study-read");
  }
  async function challengeVisit(program) {
    let intervened = false;
    const pending = runShellLese({ page, carrier, endpoint, sdk, program, profile: "study",
      async beforeClick() {
        await page.locator("#home-study-settings").click();
        await page.locator("#home-study-route").selectOption("");
        await page.locator("#home-study-settings").click();
        await page.locator("#hub-mission-open").click();
        assert.equal(await room.isVisible(), true);
        await close();
        intervened = true;
      },
    });
    await assert.rejects(pending, /stale_revision|stale revision|control is disabled/);
    assert.equal(intervened, true);
    assert.equal(await room.isVisible(), false, "A delayed request reopened a dialog the operator closed");
    await checkPrimer("closed");
    const fresh = await run(open, "study");
    assert.equal(fresh.report.result.value, true);
    await close();
  }
  await t.test("prepared open and observe", () => exercise(prepared));
  await t.test("prepared: a manual open and close retires a pending click", () => challengeVisit(open));
  async function checkSingle(name, source) {
    await t.test(name + ": respect manual close and resume across seven states",
      () => exercise((profile, afterClick) => run(source, profile, afterClick)));
    await t.test(name + ": a manual open and close retires a pending click", () => challengeVisit(source));
  }
  await checkSingle("single script", await sample("visit-study.lese"));
  const file = process.env.KYUUBIKI_LESELANG_STUDY_SOURCE;
  if (file !== undefined) await checkSingle("local candidate", await readStudyCandidate(file));
}
