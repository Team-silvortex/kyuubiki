// Optional observer for a disposable, loopback-only native harness trial.
// Lives only in the copied Workbench editor. No Hub, model or IPC traffic.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";

export function observeFrames(endpoint) {
  if (location.pathname !== "/research/harness" || window === window.top) return;
  const visit = crypto.randomUUID();
  const all = (el, selector) => [...(el?.querySelectorAll(selector) ?? [])];
  const one = selector => document.querySelector(selector);
  const id = v => /^[\w-]{1,64}$/.test(v ?? "") ? v : null;
  const queue = [];
  let seq = 0, frames = 0, previous, last = 0, errors = 0;
  function send() {
    if (!queue.length) return;
    const data = JSON.stringify({ visit, seq: ++seq, frames, errors, events: queue.splice(0, 20) });
    fetch(endpoint, { method: "POST", body: data, credentials: "omit", keepalive: true,
      cache: "no-store", referrerPolicy: "no-referrer", redirect: "error" })
      .then(response => { if (!response.ok) errors++; }, () => { errors++; });
  }
  function take() {
    const bar = one("[data-harness-follow]");
    if (!bar) return;
    const s = window.__kyuubikiGui?.state();
    const vp = one('[data-workbench-panel="viewport"]');
    const spatial = vp?.querySelector(".viewport-3d-shell");
    const selected = all(spatial, "[data-truss3d-node].node-base--active");
    const group = spatial?.querySelector("[data-workbench-3d-readout]");
    const box = group?.querySelector("rect");
    const card = box?.getBoundingClientRect();
    // Only numeric displacement lines, never object names or arbitrary SVG text.
    const readoutMm = [], overflow = [];
    for (const [i, text] of all(group, "text").entries()) {
      const value = /^(?:(avg|max) )?\|u\| [\de+.-]+ m · ([\de+.-]{1,16}) mm$/.exec(text.textContent);
      if (value) readoutMm.push([value[1] ?? "point", value[2]]);
      const bounds = text.getBBox();
      if (bounds.x < 0 || bounds.y < 0 || bounds.x + bounds.width > box.width.baseVal.value ||
          bounds.y + bounds.height > box.height.baseVal.value) overflow.push(i);
    }
    const covered = card ? selected.filter(node => {
      const b = node.getBoundingClientRect();
      return b.left < card.right && b.right > card.left && b.top < card.bottom && b.bottom > card.top;
    }).map(node => Number(node.dataset.truss3dNode)) : [];
    const metric = bar.querySelector("bdi[title]:not([data-harness-metric])");
    const receipt = one('[data-workbench-research="receipt"]');
    const solver = bar.querySelector("[data-harness-solver]");
    const percent = el => {
      const match = /^(\d{1,3})%$/.exec(el?.textContent ?? "");
      return match && el.getClientRects().length ? Number(match[1]) : null;
    };
    const grid = one("[data-workbench-node-count]")?.closest(".metric-grid");
    const marker = bar.querySelector('[role="status"] small')?.textContent?.trim();
    const visible = vp?.getBoundingClientRect();
    return {
      mode: id(one("[data-editor-mode]")?.dataset.editorMode), phase: id(bar.dataset.phase),
      hidden: document.hidden, paused: bar.dataset.paused === "true",
      viewing: Number(bar.querySelector("[data-harness-viewing]")?.dataset.harnessViewing ?? 0),
      trial: bar.querySelector("[data-trial-ordinal]")?.dataset.trialOrdinal ??
        marker?.match(/^(?:T|Trial |Case |P|A|D|S)?0?([1-6])\b/i)?.[1] ?? null,
      completed: Number(bar.querySelector("[data-checked-trials]")?.dataset.checkedTrials ??
        bar.querySelector("bdi")?.textContent?.match(/\d+/)?.[0] ?? 0),
      project: id(s?.selectedProjectId), model: id(s?.selectedModelId), version: id(s?.selectedVersionId),
      kind: id(s?.studyKind), status: id(s?.jobStatus), result: s?.hasResult === true,
      job: id(metric?.title), displayed: Number(metric?.textContent?.match(/\d+/)?.[0] ?? 0),
      receipt: receipt?.getClientRects().length ? {
        phase: id(receipt.dataset.phase), status: id(receipt.querySelector("b")?.textContent),
        job: id(receipt.querySelector("bdi")?.textContent),
      } : null,
      solver: solver?.getClientRects().length ? {
        stage: id(solver.dataset.harnessSolver),
        percent: percent(solver.querySelector("[data-harness-percent]")),
      } : null,
      inspectorPercent: percent(grid?.querySelectorAll("strong")[2]),
      metrics: all(bar, "[data-harness-metric]").map(el => {
        const data = el.querySelector("data");
        const raw = Number(data?.value);
        const [number, unit] = (data?.textContent ?? "").split(" ");
        const prefix = el.dataset.harnessMetric + " · " + raw + " ";
        return [id(el.dataset.harnessMetric), raw, Number(number), id(unit),
          el.title.startsWith(prefix) ? id(el.title.slice(prefix.length)) : null];
      }),
      viewport: visible && visible.width > 0 && visible.height > 0 && visible.top < innerHeight && visible.bottom > 0,
      nodes: Number(one("[data-workbench-node-count]")?.textContent) || 0,
      selection: s?.selectedTruss3dNodeIndices?.slice(0, 24) ?? [], node: s?.selectedNode ?? null,
      active: selected.map(el => Number(el.dataset.truss3dNode)).slice(0, 24), covered: covered.slice(0, 24),
      readoutMm, overflow,
      deformation: spatial?.querySelector("[data-deformation-view]")?.dataset.deformationView ?? null,
      gizmos: all(spatial, "line.gizmo-line").length,
      points: all(spatial, "[data-truss3d-node]").slice(0, 24).map(el =>
        [Number(el.dataset.truss3dNode), el.cx.baseVal.value, el.cy.baseVal.value]),
      preset: spatial ? id(s?.truss3dViewPreset) : null, zoom: Number(spatial?.dataset.cameraZoom) || 0,
      planar: spatial ? [] : all(vp, ".viewport-svg circle.node-base").slice(0, 24).map(el => [
        el.cx.baseVal.value, el.cy.baseVal.value, el.classList.contains("node-base--active")]),
    };
  }
  new PerformanceObserver(list => {
    for (const e of list.getEntries()) {
      const url = new URL(e.name);
      if (url.origin !== location.origin || !/^\/api\/v1\/(?:fem\/[\w-]+\/jobs|jobs\/[\w-]+|models(?:\/[\w-]+)?|model-versions\/[\w-]+|projects)$/.test(url.pathname)) continue;
      if (queue.length < 80) queue.push({ resource: url.pathname, start: e.startTime, end: e.responseEnd });
      else errors++;
    }
  }).observe({ entryTypes: ["resource"] });
  function tick(t) {
    if (frames >= 120000 || seq >= 4096) return;
    frames++;
    try {
      const row = take();
      if (row) {
        const key = JSON.stringify(row);
        if (key !== previous || t - last >= 1000) {
          if (queue.length < 80) queue.push({ t, observedAt: performance.now(), frame: frames, ...row });
          else errors++;
          previous = key;
          last = t;
        }
      }
    } catch { errors++; }
    requestAnimationFrame(tick);
  }
  setInterval(send, 250);
  window.addEventListener("pagehide", send);
  requestAnimationFrame(tick);
}

export async function traceEditor(root, frontend) {
  const origin = new URL(frontend);
  assert.equal(frontend, "http://127.0.0.1:" + origin.port);
  assert.ok(+origin.port > 1024 && ![3000,4000,5001,5002].includes(+origin.port));
  const route = "/" + randomUUID();
  const batches = [];
  let bytes = 0;
  const server = createServer({ requestTimeout: 5000 }, (req, res) => {
    const stop = status => { res.writeHead(status); res.end(); };
    if (req.url !== route || req.method !== "POST" || req.headers.origin !== frontend ||
        req.headers["transfer-encoding"] || !/^text\/plain\b/i.test(req.headers["content-type"] ?? ""))
      return stop(403);
    const size = Number(req.headers["content-length"]);
    if (!(size > 0 && size <= 65536) || bytes + size > 8e6 || batches.length >= 4096) return stop(413);
    bytes += size;
    let body = "";
    req.setEncoding("utf8");
    req.on("data", s => { body += s; });
    req.on("end", () => {
      try {
        const row = JSON.parse(body);
        if (!Number.isSafeInteger(row.seq) || !Array.isArray(row.events) || row.events.length > 20) return stop(400);
        batches.push(row);
        res.setHeader("Access-Control-Allow-Origin", frontend);
        stop(204);
      } catch { stop(400); }
    });
  });
  const close = () => { server.close(); server.closeAllConnections(); };
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const { port } = server.address();
    assert.ok(port > 1024 && ![3000,4000,5001,5002].includes(port));
    const file = path.join(root, "research", "harness.html");
    const html = await readFile(file, "utf8");
    assert.equal(html.split("</body>").length, 2);
    const client = "(" + observeFrames.toString() + ")('http://127.0.0.1:" + port + route + "');";
    await writeFile(path.join(root, "trial-frames.js"), client, { flag: "wx" });
    await writeFile(file, html.replace("</body>", '<script src="/trial-frames.js" defer></script></body>'));
    return { close, batches, sha256: createHash("sha256").update(client).digest("hex") };
  } catch (e) { close(); throw e; }
}
