// Opt-in production Workbench, private Orchestra library and live local Rust Agents.
// Only a single row in a deliberately wrong browser response is substituted.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { promisify } from "node:util";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { chromium } from "../../apps/frontend/node_modules/playwright/index.mjs";
import { launchIntegrationBrowser } from "./playwright-browser.shared.mjs";
import { withStudyServices } from "./hub-research-live.shared.mjs";

const out = process.env.KYUUBIKI_PANEL_SHOTS;
const n = 500;
// Separate force from moment numerically and cross the temperature zero.
const shifted = process.argv.includes("--shifted");
const length = shifted ? 0.8 : 1;
const hot = shifted ? 30 : 70;
const sequence = (length, generate) => Array.from({ length }, (_, i) => generate(i));
function model(heat) {
  return {
    nodes: sequence(n + 1, i => heat
      ? { id: "n" + i, x: i / n, fix_temperature: !i || i === n, temperature: !i ? hot : i === n ? hot - 50 : 0, heat_load: 0 }
      : { id: "b" + i, x: length * i / n, fix_y: !i, fix_rz: !i, load_y: i === n ? -3 : 0, moment_z: 0 }),
    elements: sequence(n, i => ({
      id: (heat ? "e" : "m") + i, node_i: i, node_j: i + 1,
      ...(heat ? { area: 1, conductivity: 2 } :
        { youngs_modulus: 2e11, moment_of_inertia: 1e-8, section_modulus: 1e-6, distributed_load_y: 0 }),
    })),
  };
}

const exec = promisify(execFile);
const probe = "tests/integration/workbench-result-window-readback";

async function prepareReaders(directory) {
  const rust = path.join(directory, "readback" + (process.platform === "win32" ? ".exe" : ""));
  const { stdout } = await exec("cargo", ["build", "--offline", "--locked", "--lib", "--manifest-path",
    "sdks/rust/Cargo.toml", "--message-format=json"], { timeout: 120_000, maxBuffer: 8_000_000 });
  const artifact = stdout.trim().split("\n").map(line => JSON.parse(line))
    .find(entry => entry.reason === "compiler-artifact" && entry.target.name === "kyuubiki_headless_sdk");
  const library = artifact?.filenames.find(file => file.endsWith(".rlib"));
  assert.ok(library, "expected the locally built Rust SDK");
  await exec("rustc", ["--edition=2024", "-L", "dependency=" + path.join(path.dirname(library), "deps"),
    "--extern", "kyuubiki_headless_sdk=" + library, probe + ".rs", "-o", rust], { timeout: 60_000 });
  const lib = "sdks/elixir/_build/test/lib/";
  return {
    rust: [rust],
    python: ["python3", "-B", "-s", probe + ".py"],
    elixir: ["elixir", "--erl", "+S 2:2", "-pa", lib + "jason/ebin", "-pa", lib + "kyuubiki_sdk/ebin", probe + ".exs"],
  };
}

// Readers are independent: no resubmissions, shared SDK cache or full-result input.
async function readBack(readers, api, run, expected) {
  const { port, hostname } = new URL(api);
  assert.equal(hostname, "127.0.0.1");
  assert.ok(Number(port) > 1024 && !["3000", "4000", "5001", "5002"].includes(port));
  const evidence = {};
  for (const [name, [program, ...args]] of Object.entries(readers)) {
    const { stdout } = await exec(program, [...args, port, run.id], {
      env: { PATH: process.env.PATH, LANG: "en_US.UTF-8", PYTHONPATH: path.resolve("sdks/python") },
      maxBuffer: 2_000_000, timeout: 30_000,
    });
    const pages = stdout.trim().split("\n").map(line => JSON.parse(line));
    const counts = {};
    for (const kind of ["nodes", "elements"]) {
      const rows = expected[kind];
      counts[kind] = [];
      for (let offset = 0; offset < rows.length; offset += 240) {
        const page = pages.shift();
        const count = Math.min(240, rows.length - offset);
        assert.deepEqual([page.job_id, page.kind, page.total, page.offset, page.limit, page.returned, page.items.length],
          [run.id, kind, rows.length, offset, 240, count, count], name + " page " + kind + " " + offset);
        for (const [index, row] of page.items.entries()) {
          assert.deepEqual(row, rows[offset + index], name + " " + kind + " row " + (offset + index));
        }
        counts[kind].push(count);
      }
    }
    assert.equal(pages.length, 0);
    evidence[name] = { id: run.id, ...counts };
  }
  return evidence;
}

async function solve(api, heat, readers) {
  const kind = heat ? "heat-bar-1d" : "beam-1d";
  const read = async (url, opts) => {
    const reply = await fetch(api + "/api/v1/" + url, { ...opts, signal: AbortSignal.timeout(15_000) });
    assert.ok(reply.ok, kind + ": " + reply.status);
    return reply.json();
  };
  const input = model(heat);
  let job = (await read("fem/" + kind + "/jobs", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input),
  })).job;
  const id = job.job_id;
  for (let i = 0; i < 120 && !["completed", "failed", "cancelled"].includes(job.status); i++) {
    await wait(125);
    job = (await read("jobs/" + id)).job;
    assert.equal(job.job_id, id);
  }
  assert.equal(job.status, "completed");
  const envelope = await read("results/" + id);
  assert.equal(envelope.job_id, id);
  const { nodes, elements } = envelope.result;
  assert.equal(nodes.length, n + 1);
  assert.equal(elements.length, n);
  let maxNodeError = 0, maxElementError = 0;
  for (const [i, node] of nodes.entries()) {
    const x = (heat ? 1 : length) * i / n;
    assert.equal(node.index, i);
    assert.equal(node.id, input.nodes[i].id);
    assert.equal(node.x, x);
    const expected = heat ? hot - 50 * x : -3 * x * x * (3 * length - x) / (6 * 2e11 * 1e-8);
    maxNodeError = Math.max(maxNodeError, Math.abs((heat ? node.temperature : node.uy) - expected));
  }
  for (const [i, element] of elements.entries()) {
    assert.deepEqual([element.index, element.node_i, element.node_j], [i, i, i + 1]);
    const expected = heat ? 100 : 3 * length * (1 - i / n) / 1e-6;
    maxElementError = Math.max(maxElementError, Math.abs((heat ? element.heat_flux : element.max_bending_stress) - expected));
  }
  // Absolute errors, K and W/m^2, or m and Pa. Never divide by zero at a restraint.
  assert.ok(maxNodeError < (heat ? 1e-8 : 1e-9), kind + " node error " + maxNodeError);
  assert.ok(maxElementError < (heat ? 1e-7 : 10), kind + " element error " + maxElementError);
  const run = { id, kind, heat, maxNodeError, maxElementError, midpoint: nodes[n / 2], tip: nodes[n], root: elements[0] };
  return readers ? { ...run, readBack: await readBack(readers, api, run, envelope.result) } : run;
}

async function openResult(page, id) {
  await page.evaluate(() => window.__kyuubikiPwdt.openSidebar("library"));
  await page.evaluate(() => window.__kyuubikiPwdt.openTabs({ libraryTab: "jobs" }));
  await page.locator(`[data-workbench-history-job-id="${id}"]`).click();
  await page.locator(".viewport-window-bar").waitFor();
}

async function readFrame(page, run, start, label) {
  const bar = page.locator(".viewport-window-bar");
  const last = Math.min(start + 240, n);
  const name = (run.heat ? "n" : "b");
  await bar.getByText("Rows: " + (start + 1) + "-" + (start + 240), { exact: true }).waitFor();
  // A horizontal SVG line has a zero-height layout box even when its stroke is painted.
  await page.locator(`[data-line-element="${last - 1}"]`).waitFor({ state: "attached" });
  const svg = page.locator('svg[aria-label="2d line response"]');
  const frame = await svg.evaluate(view => {
    const stage = view.closest(".canvas-stage").getBoundingClientRect();
    const inside = ({ left, right, top, bottom }) => left >= stage.left - 1 && top >= stage.top - 1 &&
      right <= stage.right + 1 && bottom <= stage.bottom + 1;
    const labels = [...view.querySelectorAll(".node-label")].map(node => ({
      name: node.textContent, rect: node.getBoundingClientRect(),
    })).sort((a, b) => a.rect.left - b.rect.left);
    const painted = el => {
      const style = getComputedStyle(el);
      const bounds = el.getBBox();
      const clip = view.querySelector("clipPath rect").getBBox();
      return style.visibility === "visible" && style.display !== "none" && style.stroke !== "none" &&
        parseFloat(style.strokeWidth) > 0 && Number(style.opacity) > 0 && bounds.width > 0 &&
        bounds.x >= clip.x && bounds.x + bounds.width <= clip.x + clip.width &&
        bounds.y >= clip.y && bounds.y + bounds.height <= clip.y + clip.height;
    };
    const read = attr => [...view.querySelectorAll(`[${attr}]`)].filter(painted).map(el => ({
      index: Number(el.getAttribute(attr)), x1: Number(el.getAttribute("x1")), x2: Number(el.getAttribute("x2")),
      y1: Number(el.getAttribute("y1")), y2: Number(el.getAttribute("y2")), stroke: getComputedStyle(el).stroke,
    }));
    const base = read("data-line-element");
    const moved = read("data-line-deformed");
    const continuous = lines => lines.every(({ x1, x2, y1, y2 }, i) => x2 > x1 && Number.isFinite(y1 + y2) &&
      (!i || (x1 === lines[i-1].x2 && y1 === lines[i-1].y2)));
    return {
      labels: labels.map(l => l.name),
      fitted: inside(view.getBoundingClientRect()) && labels.every(l => inside(l.rect)),
      spaced: labels.every((l, i) => !i || labels[i-1].rect.right + 1 <= l.rect.left),
      continuous: continuous(base) && continuous(moved),
      base: base.map(l => l.index), moved: moved.map(l => l.index),
      overlapColor: base.find(l => l.index === 300)?.stroke, scale: view.dataset.lineScale,
      lastY: moved.at(-1)?.y2, initialY: base.at(-1)?.y2,
    };
  });
  const indices = sequence(last - start, i => i + start);
  assert.deepEqual(frame.base, indices);
  assert.deepEqual(frame.moved, run.heat ? [] : indices);
  assert.equal(frame.labels[0], name + start);
  assert.equal(frame.labels.at(-1), name + last);
  assert.ok(frame.spaced && frame.fitted && frame.continuous, "clipping, overlapping labels or disconnected edges at " + start);
  if (!run.heat) {
    assert.ok(frame.lastY > frame.initialY);
    const expected = length * (last - start) / n * 0.075 / Math.abs(run.tip.uy);
    assert.ok(Math.abs(Number(frame.scale) - expected) < 1e-7, "scale must use the global peak");
  } else {
    assert.equal(frame.scale, undefined);
    assert.match(await svg.locator("[data-line-element]").first().textContent(), /W\/m²/u);
  }
  if (out && label) await page.screenshot({ path: path.join(out, run.kind + "-" + label + ".png") });
  return { start, last, count: indices.length, labels: frame.labels, overlapColor: frame.overlapColor, scale: frame.scale };
}

async function inspectResult(page, run) {
  const panel = page.locator('[data-workbench-panel="inspector"]');
  const fields = await panel.locator(".form-grid label").evaluateAll(nodes => Object.fromEntries(
    nodes.map(label => [label.querySelector("span")?.textContent, label.querySelector("input")?.value])));
  assert.equal(fields["Selected node"], run.tip.id);
  assert.equal(Number(fields["Node X"]), run.tip.x);
  const field = run.heat ? "Result · Temperature" : "Displacement magnitude";
  const value = run.heat ? run.tip.temperature : run.tip.displacement_magnitude;
  assert.equal(fields[field], value.toExponential(3));
  assert.ok(!("Max temperature" in fields), "a nodal value is not a global extreme");
  if (run.heat) assert.equal(Number(fields.Temperature), run.tip.temperature);
  if (out) await page.screenshot({ path: path.join(out, run.kind + "-selected.png") });
  await panel.locator('[data-workbench-inspector-tab-target="result"]').click();
  await panel.locator('[data-workbench-inspector-navigation="result"]').getByRole("button", { name: "Details" }).click();
  async function readMetrics() {
    const rows = panel.locator("[data-workbench-metric]");
    await rows.first().waitFor();
    return rows.evaluateAll(items => items.map(item => ({
      field: item.dataset.workbenchMetric,
      label: item.querySelector("span").textContent,
      value: Number(item.querySelector("strong").textContent),
    })));
  }
  const metrics = await readMetrics();
  const readout = Object.fromEntries(metrics.map(row => [row.field, row.value]));
  assert.equal(new Set(metrics.map(row => row.label)).size, metrics.length);
  if (run.heat) {
    assert.deepEqual(metrics.map(row => row.label), ["Max temperature", "Max heat flux (W/m²)"]);
    assert.deepEqual(readout, { max_temperature: hot, max_heat_flux: 100 });
  } else {
    assert.deepEqual(metrics.map(row => row.label), [
      "max Displacement magnitude (m)", "Max stress (Pa)", "Max shear force (N)", "Max moment (N·m)", "Max rotation (rad)",
    ]);
    assert.ok(Math.abs(readout.max_displacement - Math.abs(run.tip.uy)) < 1e-9);
    assert.ok(Math.abs(readout.max_stress - run.root.max_bending_stress) < 10);
    assert.equal(readout.max_shear_force, 3);
    assert.equal(readout.max_moment, 3 * (length * 10) / 10);
  }
  if (out) await page.screenshot({ path: path.join(out, run.kind + "-details.png") });
  await panel.locator('[data-workbench-inspector-tab-target="actions"]').click();
  await panel.locator('[data-workbench-inspector-actions-target="exports"]').click();
  assert.deepEqual(await readMetrics(), metrics, "export preview must use the same quantities and units");
  if (out) await page.screenshot({ path: path.join(out, run.kind + "-exports.png") });
  return { node: fields["Selected node"], field, value: fields[field], metrics };
}

async function inspect(browser, frontend, run) {
  const page = await browser.newPage({ viewport: { width: 1320, height: 800 }, locale: "en-US" });
  page.setDefaultTimeout(15_000);
  const errors = [];
  const tails = [];
  page.on("pageerror", error => errors.push(error.message));
  const bar = page.locator(".viewport-window-bar");
  const go = name => bar.getByRole("button", { name, exact: true }).click();
  const pathToChunks = "/api/v1/results/" + run.id + "/chunks/";
  let corrupt = true;
  await page.route(url => url.pathname.startsWith(pathToChunks), async route => {
    const url = new URL(route.request().url());
    if (url.searchParams.get("offset") !== "261") return route.continue();
    tails.push(url.pathname.slice(pathToChunks.length));
    if (!corrupt || !url.pathname.endsWith("/elements")) return route.continue();
    const response = await route.fetch();
    const payload = await response.json();
    payload.items[0] = payload.items[1];
    await route.fulfill({ response, json: payload });
  });
  try {
    await page.goto(frontend + "/?kyuubikiApiBaseUrl=" + encodeURIComponent(frontend), { waitUntil: "networkidle" });
    await page.waitForFunction(() => Boolean(window.__kyuubikiPwdt));
    await openResult(page, run.id);
    const first = await readFrame(page, run, 0, "first");
    await go("End");
    await page.waitForFunction(() => window.__kyuubikiPwdt.state().message?.includes("262-501"));
    await page.waitForLoadState("networkidle");
    assert.deepEqual(await readFrame(page, run, 0, "rejected"), first);
    assert.deepEqual([...tails].sort(), ["elements", "nodes"], "do not retry a rejected page on rollback");
    corrupt = false;
    await go("End");
    const final = await readFrame(page, run, 261, "last");
    const recovered = await page.evaluate(() => window.__kyuubikiPwdt.state().message);
    assert.doesNotMatch(recovered ?? "", /failed|timed out/i);
    assert.equal(await page.getByText(/Failed · 262-501/).count(), 0);
    assert.deepEqual([...tails].sort(), ["elements", "elements", "nodes", "nodes"]);
    assert.ok(await bar.getByRole("button", { name: "Next" }).isDisabled());
    await go("Previous");
    const middle = await readFrame(page, run, 240, "middle");
    assert.equal(middle.overlapColor, final.overlapColor, "same member, same field scale");
    await go("Next");
    assert.deepEqual(await readFrame(page, run, 261), final);
    await go("Start");
    assert.deepEqual(await readFrame(page, run, 0), first);
    await go("End");
    await readFrame(page, run, 261);
    await page.evaluate(() => window.__kyuubikiPwdt.openSidebar("model"));
    await page.locator('[data-line-node="500"] circle.node-base').click({ timeout: 5000 });
    await page.waitForFunction(() => window.__kyuubikiPwdt.state().selectedNode === 500, null, { timeout: 5000 });
    const inspector = await inspectResult(page, run);
    assert.deepEqual(errors, []);
    return { ...run, first, middle, final, tails, selected: 500, inspector, recovered };
  } catch (err) {
    const state = await page.evaluate(() => {
      const s = window.__kyuubikiPwdt?.state();
      return { message:s?.message, selectedNode:s?.selectedNode, study:s?.studyKind };
    }).catch(() => null);
    console.error({ errors, tails, state });
    throw err;
  } finally {
    await page.close();
  }
}

async function validate({ frontend, api, observeAgents }, readers) {
  const browser = await launchIntegrationBrowser(chromium);
  try {
    const jobs = [];
    for (const heat of [true, false]) {
      const checked = await inspect(browser, frontend, await solve(api, heat, readers));
      jobs.push(checked);
      console.log(JSON.stringify(checked));
    }
    const agents = (await observeAgents()).map(({ id, os, arch, starts, executable_sha256 }) =>
      ({ id, os, arch, starts, executable_sha256 }));
    assert.ok(agents.some(a => a.starts > 0));
    if (out) await writeFile(path.join(out, "windows.json"), JSON.stringify({ agents, jobs }, null, 2));
  } finally {
    await browser.close();
  }
}

if (out) await mkdir(out, { recursive: true });
if (process.argv.includes("--sdks")) {
  const directory = await mkdtemp(path.join(tmpdir(), "kyuubiki-sdk-readback-"));
  try {
    const readers = await prepareReaders(directory);
    await withStudyServices(services => validate(services, readers));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
} else {
  await withStudyServices(services => validate(services, null));
}
