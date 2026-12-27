// Opt-in: one real local solver job, two independent Workbench sessions.
// No model service, no precomputed responses. Only the fault pass alters a browser read.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { chromium } from "../../apps/frontend/node_modules/playwright/index.mjs";
import { launchIntegrationBrowser } from "./playwright-browser.shared.mjs";
import { withStudyServices } from "./hub-research-live.shared.mjs";

import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { describeLeselang, leseWorker } from "./leselang-version.shared.mjs";
import { controlProgram } from "./workbench-leselang-projection-author.shared.mjs";
import { checkLeseReceipt, routeLeselangBridge, runGrantedLese } from "./leselang-browser-bridge.shared.mjs";

const out = process.env.KYUUBIKI_PANEL_SHOTS;
const sizes = [[190, 10, 10], [190, 10, 9], [190, 9, 9], [190, 9, 10], [188.25, 10, 9], [188.226, 10, 9]];
const force = i => i < 48 ? 120.12 : i < 96 ? 120 : 60;
const input = { nodes: [], elements: [] };

// The six two-member holders repeat eight times per force. The final page overlaps
// 48 members, without including the peak stress or displacement of the first page.
for (let i = 0; i < 144; i++) {
  const x = (i % 16) * 0.45, y = -Math.floor(i / 16) * 0.32;
  const [h, a, b] = sizes[i % 6], base = i * 3;
  for (const [j, X, Y] of [[0, x, y], [1, x, y - h / 1000], [2, x + 0.32, y]]) {
    input.nodes.push({
      id: "n" + (base + j), x: X, y: Y, z: 0, fix_x: j < 2, fix_y: j < 2, fix_z: true,
      load_x: 0, load_y: j === 2 ? -force(i) : 0, load_z: 0,
    });
  }
  for (const [j, area] of [[0, a], [1, b]]) {
    input.elements.push({ id: "e" + (2 * i + j), node_i: base + j, node_j: base + 2,
      area: area * 1e-6, youngs_modulus: 69e9 });
  }
}

function checkSolution(result) {
  assert.deepEqual([result.nodes.length, result.elements.length], [432, 288]);
  let energy = 0, maxMm = 0, maxMPa = 0, errMm = 0, errMPa = 0;
  const groups = [];
  for (let i = 0; i < 144; i++) {
    // Independent equilibrium + virtual work (N, mm, MPa).
    const [h, a, b] = sizes[i % 6], L = 320, d = Math.hypot(L, h), E = 69000, P = force(i);
    const ux = P * L ** 2 / (E * a * h);
    const uy = -P * (L ** 3 / a + d ** 3 / b) / (E * h ** 2);
    const stresses = [P * L / (h * a), -P * d / (h * b)];
    for (let j = 0; j < 3; j++) {
      const n = result.nodes[i * 3 + j];
      assert.deepEqual([n.id, n.index], ["n" + (i * 3 + j), i * 3 + j]);
      errMm = Math.max(errMm, Math.abs(n.ux * 1000 - (j === 2 ? ux : 0)),
        Math.abs(n.uy * 1000 - (j === 2 ? uy : 0)), Math.abs(n.uz * 1000));
    }
    for (let j = 0; j < 2; j++) {
      const e = result.elements[i * 2 + j];
      assert.deepEqual([e.id, e.index, e.node_i, e.node_j], ["e" + (i * 2 + j), i * 2 + j, i * 3 + j, i * 3 + 2]);
      errMPa = Math.max(errMPa, Math.abs(e.stress / 1e6 - stresses[j]));
    }
    energy -= P * uy / 2000;
    maxMm = Math.max(maxMm, Math.hypot(ux, uy));
    maxMPa = Math.max(maxMPa, ...stresses.map(Math.abs));
    const tip = result.nodes[3 * i + 2];
    if (i % 6 === 0) groups.push([]);
    if (Math.hypot(tip.ux, tip.uy, tip.uz) * 1000 <= 0.45 &&
        [0, 1].every(j => Math.abs(result.elements[i * 2 + j].stress) <= 50e6)) groups.at(-1).push(i % 6 + 1);
  }
  const pass = { "120.12": [1, 2, 4], "120": [1, 2, 4, 5, 6], "60": [1, 2, 3, 4, 5, 6] };
  groups.forEach((group, index) => assert.deepEqual(group, pass[force(6 * index)]));
  assert.ok(errMm < 1e-9 && errMPa < 1e-8);
  assert.ok(Math.abs(result.max_displacement * 1000 - maxMm) < 1e-9);
  assert.ok(Math.abs(result.max_stress / 1e6 - maxMPa) < 1e-8);
  assert.ok(Math.abs(energy - result.total_strain_energy) < 1e-10);
  return { pass, errMm, errMPa, maxMm, maxMPa, energyJ: result.total_strain_energy };
}

async function solve(api) {
  async function read(route, options) {
    const res = await fetch(api + "/api/v1/" + route, { ...options, signal: AbortSignal.timeout(15000) });
    assert.ok(res.ok, route + " failed: " + res.status);
    return res.json();
  }
  let { job } = await read("fem/truss-3d/jobs", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input),
  });
  const id = job.job_id;
  for (let i = 0; i < 160 && !["completed", "failed"].includes(job.status); i++) {
    await wait(120);
    job = (await read("jobs/" + id)).job;
    assert.equal(job.job_id, id);
  }
  assert.equal(job.status, "completed");
  const envelope = await read("results/" + id);
  assert.equal(envelope.job_id, id);
  return { id, result: envelope.result, solution: checkSolution(envelope.result) };
}

// Observe actual line draws. The transparent SVG hit targets are not the color source.
function watchColors() {
  const proto = WebGLRenderingContext.prototype;
  const draw = proto.drawArrays, buffer = proto.bufferData;
  const values = new WeakMap();
  proto.bufferData = function (target, data, ...rest) {
    if (target === this.ARRAY_BUFFER && data instanceof Float32Array) {
      values.set(this.getParameter(this.ARRAY_BUFFER_BINDING), data.slice());
    }
    return buffer.call(this, target, data, ...rest);
  };
  proto.drawArrays = function (mode, first, count) {
    const result = draw.call(this, mode, first, count);
    if (mode !== this.LINES || count < 192) return result;
    const record = { count };
    for (let i = 0; i < 4; i++) {
      if (!this.getVertexAttrib(i, this.VERTEX_ATTRIB_ARRAY_ENABLED)) continue;
      const size = this.getVertexAttrib(i, this.VERTEX_ATTRIB_ARRAY_SIZE);
      const data = values.get(this.getVertexAttrib(i, this.VERTEX_ATTRIB_ARRAY_BUFFER_BINDING));
      if (data && (size === 3 || size === 4)) record[size] = [...data.subarray(size * first, size * (first + count))];
    }
    if (record[4] && record[3]) {
      window.spatialDraws = [window.spatialDraws?.[1], record];
    }
    return result;
  };
}

const invoke = (page, action, payload = {}) => bounded(page.evaluate(
  ({ action, payload }) => window.__kyuubikiPwdt.invoke(action, payload), { action, payload }));
const select = (page, ...indices) =>
  invoke(page, "selection/set3d", { nodeIndices: indices, anchorNodeIndex: indices[0] });
const screenshot = async (page, name) => {
  if (out) await page.screenshot({ path: path.join(out, name + ".png") });
};
const settle = page => page.evaluate(() => new Promise(resolve =>
  requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));

async function open(browser, frontend, id, intercept) {
  const page = await browser.newPage({ viewport: { width: 1320, height: 800 }, locale: "en-US" });
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("request", req => {
    if (req.method() === "POST" && /\/jobs(?:\?|$)/.test(req.url())) errors.push("unexpected resubmission");
  });
  if (intercept) await page.route(url => url.pathname === "/api/v1/results/" + id + "/chunks/elements" &&
    url.searchParams.get("offset") === "192", intercept);
  else await page.addInitScript(watchColors);
  await page.goto(frontend + "/?kyuubikiApiBaseUrl=" + encodeURIComponent(frontend), { waitUntil: "networkidle" });
  await page.waitForFunction(() => Boolean(window.__kyuubikiPwdt));
  await page.evaluate(() => window.__kyuubikiPwdt.openSidebar("library"));
  await page.evaluate(() => window.__kyuubikiPwdt.openTabs({ libraryTab: "jobs" }));
  await page.locator('[data-workbench-history-job-id="' + id + '"]').click();
  await page.locator(".viewport-window-bar").waitFor();
  await invoke(page, "viewport/set3dView", { preset: "top", projection: "ortho" });
  await page.mouse.move(0, 0);
  await page.waitForLoadState("networkidle");
  assert.ok((await page.locator("body").innerText()).includes(id));
  return { page, errors };
}

async function frame(page, start, count, name, result) {
  await page.waitForFunction(({ start, count }) => {
    const lines = document.querySelectorAll("[data-truss3d-element]");
    return lines.length === count && Number(lines[0].dataset.truss3dElement) === start &&
      window.spatialDraws?.[0]?.count >= count * 2 && window.spatialDraws[1].count === count * 2 &&
      document.querySelector('[data-deformation-view="overlay"]');
  }, { start, count });
  await settle(page);
  const frame = await page.evaluate(() => {
    const box = selector => {
      const b = document.querySelector(selector).getBoundingClientRect();
      return [b.left, b.top, b.right, b.bottom].map(Math.round);
    };
    const lines = [...document.querySelectorAll("[data-truss3d-element]")].map(e => Number(e.dataset.truss3dElement));
    const [original, deformed] = window.spatialDraws;
    return {
      bar: document.querySelector(".viewport-window-bar").innerText.split("\n")[1],
      stage: box(".canvas-stage"), viewport: box(".viewport-3d-shell"),
      load: document.body.innerText.split("\n").find(s => s.includes("ΣFy")),
      lines, xyz: original[3].slice(-6 * lines.length), colors: original[4].slice(-8 * lines.length),
      moved: deformed[3], movedColors: deformed[4],
      scale: document.querySelector("[data-deformation-view]").textContent,
    };
  });
  assert.equal(frame.load, "ΣFy -14405.76 N");
  assert.equal(frame.scale, "deformed x24.0");
  assert.equal(frame.bar, "Rows: " + (start + 1) + "-" + (start + 240));
  assert.deepEqual(frame.lines, Array.from({ length: count }, (_, i) => start + i));
  const [x, y, right, bottom] = frame.viewport, [sx, sy, ex, ey] = frame.stage;
  assert.ok(x >= sx - 1 && y >= sy - 1 && right <= ex + 1 && bottom <= ey + 1 && x < right && y < bottom);
  for (let i = 0; i < count; i++) {
    const e = input.elements[start + i];
    const position = [e.node_i, e.node_j].flatMap(index => {
      const n = input.nodes[index];
      return [n.x - 3.535, n.y + 1.375, n.z];
    });
    position.forEach((v, k) => assert.ok(Math.abs(frame.xyz[6 * i + k] - v) < 1e-6, "wrong draw for " + e.id));
    const displacement = [e.node_i, e.node_j].flatMap(index => {
      const n = result.nodes[index];
      return [n.ux, n.uy, n.uz];
    });
    displacement.forEach((u, k) => assert.ok(Math.abs(frame.moved[6 * i + k] - position[k] - 24 * u) < 1e-6,
      "wrong deformation for " + e.id));
    const rgba = frame.colors.slice(8 * i, 8 * i + 4);
    assert.deepEqual(rgba, frame.colors.slice(8 * i + 4, 8 * i + 8));
    const moved = frame.movedColors.slice(8 * i, 8 * i + 4);
    assert.deepEqual(moved, frame.movedColors.slice(8 * i + 4, 8 * i + 8));
    assert.deepEqual(rgba.slice(0, 3), moved.slice(0, 3));
    assert.ok(rgba[3] < moved[3]);
  }
  await screenshot(page, name);
  return frame;
}

async function selection(page, name) {
  const state = await page.evaluate(() => {
    const host = window.__kyuubikiPwdt.state();
    const node = document.querySelector('[data-truss3d-node="' + host.selectedNode + '"]');
    const member = document.querySelector('[data-truss3d-element="' + host.selectedElement + '"]');
    const box = node?.getBoundingClientRect(), shell = document.querySelector(".viewport-3d-shell");
    const viewport = shell.getBoundingClientRect();
    return {
      node: host.selectedNode, member: host.selectedElement, zoom: Number(shell.dataset.cameraZoom),
      rows: document.querySelector(".viewport-window-bar").innerText.split("\n")[1],
      readout: document.querySelector("[data-workbench-3d-readout]")?.textContent,
      active: [...document.querySelectorAll("[data-truss3d-node].node-base--active")].map(n => Number(n.dataset.truss3dNode)),
      visible: box ? box.left >= viewport.left && box.right <= viewport.right &&
        box.top >= viewport.top && box.bottom <= viewport.bottom : member?.dataset.selected === "true",
    };
  });
  assert.ok(state.visible, JSON.stringify({ name, state }));
  if (name) await screenshot(page, name);
  return state;
}

async function checkDeformedPick(page, result) {
  // Compare DOM hit positions with physical displacements, not the renderer's own projection helper.
  async function show(mode) {
    await page.locator(".viewport-3d-shell").getByText(mode, { exact: true }).click();
    await page.mouse.move(0, 0);
    await page.locator('[data-deformation-view="' + mode + '"]').waitFor();
    await settle(page);
    return page.evaluate(() => {
      const point = i => {
        const n = document.querySelector('[data-truss3d-node="' + i + '"]');
        return [n.cx.baseVal.value, n.cy.baseVal.value];
      };
      const end = e => {
        const m = document.querySelector('[data-truss3d-element="' + e + '"]');
        return [m.x2.baseVal.value, m.y2.baseVal.value];
      };
      return { a: point(0), b: point(1), n: point(2), e: end(0), f: end(1) };
    });
  }
  const initial = await show("original");
  const moved = await show("deformed");
  await screenshot(page, "deformed");
  assert.deepEqual(await show("overlay"), initial);
  const n = result.nodes[2];
  const x = initial.n[0] + 24 * n.ux * (initial.n[0] - initial.a[0]) / 0.32;
  const y = initial.n[1] + 24 * n.uy * (initial.a[1] - initial.b[1]) / 0.19;
  assert.deepEqual(initial.a, moved.a);
  assert.deepEqual(initial.b, moved.b);
  return Math.max(...[moved.n, moved.e, moved.f].map(([px, py]) => Math.hypot(px - x, py - y)));
}

// A deterministic caller in the real pinned VM. It can only select the
// load group, change projection or focus; it cannot submit a solve.
async function checkLese(page, result, root) {
  const version = await describeLeselang(root);
  const dist = path.resolve(root, "packages/javascript/dist");
  const { createNodeAgentTransport } = await import(pathToFileURL(path.join(dist, "node/index.js")));
  const endpoint = { window: "workbench", epoch: randomUUID() };
  const bridge = await routeLeselangBridge(page, page.url(), dist);
  const carrier = createNodeAgentTransport({ executable: leseWorker(root), catalog: raw => raw });
  const actions = ["select_loads", "view_iso", "view_top", "focus"];
  const expected = input.nodes.flatMap((node, i) => node.load_y ? [i] : []);
  const receipts = [];
  async function vm(controls, button) {
    const { program } = controlProgram(button);
    const execution = await runGrantedLese({ controls, carrier, endpoint, sdk: bridge.sdk, program });
    const { receipt } = checkLeseReceipt(execution, !button);
    return { receipt, value: execution.report.result.value };
  }
  let session;
  try {
    session = await page.evaluateHandle(grant => window.__kyuubikiSpatialLeseVisit(grant),
      { actions: actions.slice().sort(), maxSteps: actions.length });
    for (const choice of actions) {
      const visit = await session.evaluateHandle(s => s.open());
      const controls = await visit.evaluateHandle(v => v.controls);
      try {
        const card = await visit.evaluate(v => v.card());
        assert.ok(Object.hasOwn(card.options, choice));
        const plan = await vm(controls, choice);
        assert.equal(plan.receipt.phase, "prepared");
        assert.equal(plan.receipt.choice, choice);
        const committed = await bounded(visit.evaluate((v, value) => v.confirm(value), plan.value));
        await assert.rejects(session.evaluate(s => s.open()), /spatial:readback_required/);
        const observe = await session.evaluateHandle(s => s.observe());
        try {
          const { receipt, value } = await vm(observe, null);
          assert.equal(value, committed);
          assert.equal(receipt.phase, "confirmed");
          assert.equal(receipt.choice, choice);
          assert.equal(receipt.remaining, actions.length - 1 - receipts.length);
          assert.equal(receipt.selected, expected.length);
          const observed = await page.evaluate(() => {
            const state = window.__kyuubikiGui.state();
            return {
              selected: state.selectedTruss3dNodeIndices, anchor: state.selectedNode, member: state.selectedElement,
              rows: document.querySelector(".viewport-window-bar").innerText.split("\n")[1],
            };
          });
          assert.deepEqual(observed.selected, expected);
          assert.equal(observed.anchor, 2);
          assert.equal(observed.member, null);
          assert.equal(observed.rows, "Rows: 1-240");
          const { step, phase, remaining, selected, centered, zoom, projection, orientation } = receipt;
          await settle(page);
          await screenshot(page, "step-" + choice);
          const heading = await page.locator(".viewport-3d-shell").getByText("preset " + orientation, { exact: true }).count();
          assert.equal(heading, 1);
          const axes = await page.evaluate(() => {
            // Every even member has the same 320 mm orientation. At 8x zoom
            // the first support may be outside the frustum. Check visible ones.
            return [...document.querySelectorAll("[data-truss3d-element]")]
              .filter(e => Number(e.dataset.truss3dElement) % 2 === 0)
              .map(e => [e.x2.baseVal.value - e.x1.baseVal.value, e.y2.baseVal.value - e.y1.baseVal.value]);
          });
          assert.ok(axes.length > 0);
          assert.ok(axes.every(([x, y]) => Math.abs(x) > 1 &&
            (orientation === "iso" ? Math.abs(y) > 1 : Math.abs(y) < 1e-3)));
          receipts.push({ choice, step, phase, remaining, selected, centered, zoom, projection, orientation,
            rows: observed.rows, horizontalBars: axes.length, direction: axes[0] });
        } finally {
          await observe.dispose();
        }
      } finally {
        await controls.dispose();
        await visit.dispose();
      }
    }
    assert.equal(receipts.at(-1).centered, true);
    await settle(page);
    const view = await selection(page, "lese");
    assert.deepEqual([...view.active].sort((a, b) => a - b), expected);
    assert.ok(view.readout.startsWith(expected.length + " nodes selected"));
    assert.ok(view.readout.includes((result.max_displacement * 1000).toFixed(6) + " mm"));
    const mm = expected.map(i => result.nodes[i]).map(n => 1000 * Math.hypot(n.ux, n.uy, n.uz));
    assert.ok(view.readout.includes((mm.reduce((a, b) => a + b) / mm.length).toFixed(6) + " mm"));
    assert.deepEqual(receipts.map(r => r.orientation), ["top", "iso", "top", "top"]);
    const members = await page.locator("[data-truss3d-element]").evaluateAll(list =>
      list.map(el => Number(el.dataset.truss3dElement)).sort((a, b) => a - b));
    assert.deepEqual(members, input.elements.map((_, i) => i));
    const covered = await page.evaluate(() => {
      const bounds = document.querySelector("[data-workbench-3d-readout] rect").getBoundingClientRect();
      const overlaps = el => {
        const b = el.getBoundingClientRect();
        return b.left < bounds.right && b.right > bounds.left && b.top < bounds.bottom && b.bottom > bounds.top;
      };
      return [...document.querySelectorAll(".viewport-3d-shell .node-base--active, .viewport-3d-shell svg > text")]
        .filter(overlaps).map(el => el.dataset.truss3dNode ?? el.textContent);
    });
    return { revision: version.revision, workerSha256: version.workerSha256, receipts, view, covered, members: members.length };
  } finally {
    if (session) {
      await session.evaluate(s => s.close());
      await session.dispose();
    }
    await carrier.close(endpoint);
    await bridge.close();
  }
}

function bounded(action) {
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("No committed Workbench response in 15 s.")), 15_000);
  });
  return Promise.race([action, deadline]).finally(() => clearTimeout(timer));
}

async function follow(browser, frontend, { id, result }) {
  const { page, errors } = await open(browser, frontend, id);
  const first = await frame(page, 0, 240, "first", result);
  const hitError = await checkDeformedPick(page, result);
  await page.locator(".viewport-window-bar").getByRole("button", { name: "End", exact: true }).click();
  const last = await frame(page, 192, 96, "last", result);
  // Compare every overlapping segment, not two sampled pixels under a hit target.
  const colors = first.colors.slice(-48 * 8), xyz = first.xyz.slice(-48 * 6);
  assert.deepEqual(colors, last.colors.slice(0, 48 * 8));
  assert.deepEqual(xyz, last.xyz.slice(0, 48 * 6));
  assert.deepEqual(first.moved.slice(-48 * 6), last.moved.slice(0, 48 * 6));
  assert.deepEqual(first.movedColors.slice(-48 * 8), last.movedColors.slice(0, 48 * 8));
  assert.ok(new Set(colors.filter((_, i) => i % 8 === 0)).size > 1);
  await page.locator('[data-truss3d-node="431"]').click();
  await page.mouse.move(0, 0);
  const trace = [];
  async function single(index, name) {
    const state = await selection(page, name);
    const n = result.nodes[index], mm = Math.hypot(n.ux, n.uy, n.uz) * 1000;
    assert.equal(state.node, index);
    assert.deepEqual(state.active, [index]);
    assert.equal(state.member, null);
    assert.ok(state.readout.startsWith(n.id + " · selected node"));
    assert.ok(state.readout.includes(mm.toFixed(6) + " mm"));
    trace.push(state);
  }
  await single(431, "manual");
  assert.deepEqual(await page.evaluate(() => window.__kyuubikiGui.state().memberDraftNodeIndices), [],
    "inspection is not a draft member");
  for (const index of [2, 431, 161]) {
    assert.equal((await select(page, index)).ok, true);
    await single(index, "auto-" + index);
  }
  assert.equal((await invoke(page, "selection/set", { elementIndex: 287 })).ok, true);
  const member = await selection(page, "member");
  assert.equal(member.member, 287);
  assert.equal(member.node, null);
  assert.match(member.readout, /^e287 .*stress -1\.31492e\+7 Pa/);
  trace.push(member);
  const indices = [431, 161, 2];
  assert.equal((await select(page, ...indices)).ok, true);
  const group = await selection(page, "group");
  const values = indices.map(index => result.nodes[index]).map(n => 1000 * Math.hypot(n.ux, n.uy, n.uz));
  assert.deepEqual([...group.active].sort((a, b) => b - a), indices);
  assert.ok(group.readout.startsWith("3 nodes selected"));
  assert.ok(group.readout.includes((values.reduce((a, b) => a + b) / 3).toFixed(6) + " mm"));
  assert.ok(group.readout.includes(Math.max(...values).toFixed(6) + " mm"));
  trace.push(group);
  await invoke(page, "viewport/focus3d");
  await settle(page);
  const focus = await selection(page, "focus-group");
  assert.equal(focus.readout, group.readout);
  assert.notEqual(focus.zoom, group.zoom);
  trace.push(focus);
  await select(page, 2);
  await invoke(page, "viewport/focus3d");
  await settle(page);
  await single(2, "focus");
  assert.ok(trace.at(-1).zoom > 2);
  // Selection alone must not silently revise a focused camera.
  await select(page, 431);
  await invoke(page, "viewport/focus3d");
  await settle(page);
  await single(431, "opposite");
  const root = process.env.KYUUBIKI_LESELANG_ROOT;
  const lese = root ? await checkLese(page, result, root) : null;
  await page.close();
  assert.deepEqual(errors, []);
  return { stage: first.stage, viewport: first.viewport, load: first.load, windows: [first.bar, last.bar],
    sharedMembers: 48, color192: colors.slice(0, 4), deformedColor192: last.movedColors.slice(0, 4),
    deformation: first.scale, trace, lese, hitError };
}

async function faults(browser, frontend, id) {
  let mode = "wrong-row", checkedValue = null;
  const log = [];
  let entered, release;
  const { page, errors } = await open(browser, frontend, id, async route => {
    const phase = mode;
    log.push(phase);
    const response = await route.fetch();
    if (phase === "wrong-row" || phase === "wrong-value") {
      const json = await response.json();
      if (phase === "wrong-row") {
        json.items[0] = json.items[1];
      } else {
        // Same job, page, ID and endpoints. Only e287 has a stale 120 N
        // stress (twice the correct 60 N value) in this browser response.
        const last = json.items.at(-1);
        assert.equal(last.id, "e287");
        assert.ok(Number.isFinite(last.stress) && last.stress !== 0);
        checkedValue = { member: last.id, actual: last.stress, injected: 2 * last.stress };
        last.stress = checkedValue.injected;
      }
      await route.fulfill({ response, json });
    } else {
      if (phase.startsWith("hold-")) {
        entered.resolve();
        await release.promise;
      }
      await route.fulfill({ response });
    }
  });
  await select(page, 2);
  const original = await selection(page);
  await assert.rejects(select(page, 432), /selection:out_of_range/);
  const before = log.length;
  await assert.rejects(select(page, 431), /selection:page_unavailable/);
  await page.waitForLoadState("networkidle");
  assert.equal(log.length, before + 1, "no automatic retry on a rejected row");
  assert.deepEqual(await selection(page, "rejected"), original);
  mode = "wrong-value";
  await assert.rejects(invoke(page, "selection/set", { elementIndex: 287 }), /selection:page_unavailable/);
  await page.waitForLoadState("networkidle");
  assert.equal(log.length, before + 2);
  assert.deepEqual(await selection(page, "rejected-value"), original);
  async function interrupt(node, name) {
    mode = "hold-" + node;
    entered = Promise.withResolvers();
    release = Promise.withResolvers();
    try {
      const slow = assert.rejects(invoke(page, "selection/query3d", { query: { kind: "indices", indices: [431] } }), /selection:interrupted/);
      await bounded(Promise.race([entered.promise, slow.then(() => assert.fail("cancelled before the delayed read"))]));
      await page.locator('[data-truss3d-node="' + node + '"]').click();
      await page.mouse.move(0, 0);
      await slow;
    } finally {
      release.resolve();
    }
    await page.waitForLoadState("networkidle");
    await settle(page);
    const pick = await selection(page, name);
    assert.equal(pick.node, node);
    assert.equal(pick.rows, original.rows);
    assert.ok(pick.readout.startsWith("n" + node + " "));
    return pick;
  }
  const manual = await interrupt(161, "takeover");
  const repeated = await interrupt(161, "takeover-repeat");
  assert.deepEqual(repeated, manual);
  assert.match(manual.readout, /^n161 /);
  mode = "retry";
  assert.equal((await select(page, 431)).ok, true);
  const retry = await selection(page, "retry");
  assert.equal(retry.node, 431);
  assert.match(retry.readout, /^n431 /);
  assert.equal(retry.rows, "Rows: 193-432");
  assert.deepEqual(log.slice(before), ["wrong-row", "wrong-value", "hold-161", "hold-161", "retry"]);
  assert.equal((await invoke(page, "selection/set3d", { memberDraftNodeIndices: [429] })).ok, true);
  await page.locator('[data-truss3d-node="428"]').click();
  await page.mouse.move(0, 0);
  const draft = () => page.evaluate(() => window.__kyuubikiGui.state().memberDraftNodeIndices);
  assert.deepEqual(await draft(), [429]);
  await assert.rejects(page.evaluateHandle(() => window.__kyuubikiSpatialLeseVisit(
    { actions: ["select_loads"], maxSteps: 1 })), /spatial:context_changed/);
  const preservedDraft = await draft();
  assert.deepEqual(preservedDraft, [429]);
  await page.close();
  assert.deepEqual(errors, []);
  return { log, original, manual, repeated, retry, preservedDraft, checkedValue };
}

if (out) await mkdir(out, { recursive: true });
await withStudyServices(async ({ api, frontend, observeAgents }) => {
  const run = await solve(api);
  const browser = await launchIntegrationBrowser(chromium);
  try {
    const followResult = await follow(browser, frontend, run);
    const controls = await faults(browser, frontend, run.id);
    const agents = (await observeAgents()).map(({ id, os, arch, starts, executable_sha256 }) =>
      ({ id, os, arch, starts, executable_sha256 }));
    assert.equal(agents.reduce((count, agent) => count + agent.starts, 0), 1);
    const report = { id: run.id, agents, solution: run.solution, ...followResult, controls };
    if (out) await writeFile(path.join(out, "spatial.json"), JSON.stringify(report, null, 2) + "\n");
    assert.ok(report.hitError < 0.001, "deformed node and member hit error: " + report.hitError);
    if (report.lese) assert.deepEqual(report.lese.covered, []);
    console.log(JSON.stringify({ id: run.id, ...run.solution, rows: followResult.trace.map(r => r.rows), faults: controls.log }));
  } finally {
    await browser.close();
  }
});
