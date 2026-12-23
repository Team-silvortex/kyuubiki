import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { ROOT } from "./desktop-shell-regression.shared.mjs";

export const vmSource = await readFile(path.join(ROOT, "apps/frontend/examples/leselang/read-active-project.lese"), "utf8");
const tool = path.join(ROOT, "workers/rust/target/debug/kyuubiki-script-runner" + (process.platform === "win32" ? ".exe" : ""));
export const cli = async (...args) => (await promisify(execFile)(tool, ["project", ...args], { timeout: 20000 })).stdout;
export const get = async url => {
  const response = await fetch(url);
  assert.equal(response.status, 200, url);
  return response.json();
};

export const locate = (p, name) => p.locator('[data-project-lese="' + name + '"]');
export const cmd = (p, action, payload) => p.evaluate(({ action, payload }) => window.__kyuubikiPwdt.invoke(action, payload), { action, payload });
export const revision = (p, value) => p.locator('[data-project-lese="editor"][data-revision="' + value + '"][aria-busy="false"]').waitFor();
export const owner = (p, id) => p.locator('[data-lese-model="' + id + '"]');

// Fresh service ports can cause an audit write on startup. Count only that exact
// event separately; any other API mutation still fails a read-only rehearsal.
export function isDriftAudit(req, url) {
  if (req.method() !== "POST" || url.pathname !== "/api/v1/security-events") return false;
  try {
    const event = req.postDataJSON();
    return event.event_type === "security_high_risk_action" && event.source === "governance" &&
      event.action === "governance/runtime-drift" && event.risk === "sensitive" && event.status === "completed";
  } catch { return false; }
}

export function projectHarness(browser) {
  const errors = [], jobs = [], writes = [], audits = [];
  async function open(frontend, language) {
    const context = await browser.newContext({ viewport: { width: 1330, height: 820 }, acceptDownloads: true });
    const p = await context.newPage();
    p.setDefaultTimeout(8000);
    p.on("pageerror", error => errors.push(error.message));
    p.on("request", req => {
      if (["GET", "OPTIONS", "HEAD"].includes(req.method())) return;
      const url = new URL(req.url());
      if (isDriftAudit(req, url)) audits.push("governance/runtime-drift");
      else if (url.pathname.startsWith("/api/")) writes.push(req.method());
      if (/\/jobs|\/submit|\/solve/.test(url.pathname)) jobs.push(req.method());
    });
    await p.goto(frontend + "/?newProject=manual&desktopLanguage=" + language, { waitUntil: "networkidle", timeout: 45000 });
    await p.waitForFunction(() => window.__kyuubikiGui?.state().projectCatalogLoaded);
    return p;
  }
  return { errors, jobs, writes, audits, open };
}

export async function manager(p) {
  await p.evaluate(() => window.__kyuubikiPwdt.openSidebar("library"));
  await p.evaluate(() => window.__kyuubikiPwdt.openTabs({ libraryTab: "projects" }));
  await p.locator('[data-workbench-library-project-page="manage"]').click();
}

export async function scripts(p, n) {
  await manager(p);
  await locate(p, "open").click();
  await revision(p, n);
}

export async function exportProject(p, zip) {
  p.once("dialog", d => d.accept());
  const [download] = await Promise.all([p.waitForEvent("download"), cmd(p, "project/exportZip", {})]);
  await download.saveAs(zip);
  return JSON.parse(await cli("inspect", zip, "--json"));
}

export async function importCopy(p, path, original) {
  await p.locator(".project-exchange-import summary").click();
  await p.locator('[data-workbench-library-project-action="import"]').setInputFiles(path);
  await p.waitForFunction(id => {
    const selected = window.__kyuubikiPwdt.state().selectedProjectId;
    return selected && selected !== id;
  }, original);
  return p.evaluate(() => window.__kyuubikiPwdt.state().selectedProjectId);
}
