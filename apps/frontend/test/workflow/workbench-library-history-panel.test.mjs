import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { copyEnCore } from "@/components/workbench/workbench-copy-en-core";
import { copyEnExtended } from "@/components/workbench/workbench-copy-en-extended";
import { copyZhCore } from "@/components/workbench/workbench-copy-zh-core";
import { copyZhExtended } from "@/components/workbench/workbench-copy-zh-extended";
import { buildLibraryJobRows } from "@/lib/workbench/view-models";

// The unit loader resolves the app aliases but leaves JSX for Next. Lower it only in this test.
register("data:text/javascript," + encodeURIComponent(`
  import ts from ${JSON.stringify(import.meta.resolve("typescript"))};
  export async function load(url, context, nextLoad) {
    const result = await nextLoad(url, context);
    if (!url.endsWith(".tsx")) return result;
    const { outputText } = ts.transpileModule(result.source, {
      fileName: "component.tsx",
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    });
    return { ...result, source: outputText };
  }
`));
const { WorkbenchLibraryHistoryPanel } = await import("@/components/workbench/library/workbench-library-history-panel");

const en = { ...copyEnCore, ...copyEnExtended };
const zh = { ...copyZhCore, ...copyZhExtended };
const jobs = [
  ["job-0000-B", "project-AB", true],
  ["job-0000-free", undefined, true],
  ["job-0000-pending", "project-A", false],
  ["job-0000-A", "project-A", true],
  ["job-0000-older", "project-A", true],
].map(([job_id, project_id, has_result]) => ({
  job_id, project_id, has_result, status: has_result ? "completed" : "running", worker_id: null, progress: 1,
}));

function panel(selectedProjectId, mode = "results", history = jobs, labels = en, historyRead = "ready") {
  const opened = [];
  const jobRows = buildLibraryJobRows({
    jobs: history, updatedAtLabel: () => "12:00",
  });
  const [card, list] = WorkbenchLibraryHistoryPanel({
    activeJobId: "job-0000-B", selectedProjectId, jobRows, jobCount: history.length,
    labels, mode, historyRead, onRefresh: () => opened.push("refresh"), onOpenHistoryJob: id => opened.push(id),
  }).props.children;
  const [heading, virtualList] = list.props.children;
  const { items, renderItem } = virtualList.props;
  return { card, heading, buttons: items.map(renderItem), opened };
}

test("latest result skips newer foreign, unlinked and pending jobs, even with a foreign active job", () => {
  const { card, opened } = panel("project-A");
  card.props.onAction();
  assert.deepEqual(opened, ["job-0000-A"]);
  assert.deepEqual(card.props.metrics.map(metric => metric.value), [2, 3]);
  assert.match(renderToStaticMarkup(card), /Project ID: project-A\b/);
});

test("result availability comes from the record even when translated status labels coincide", () => {
  const { card, opened } = panel("project-A", "results", jobs, { ...en, yes: "-", no: "-" });
  card.props.onAction();
  assert.deepEqual(opened, ["job-0000-A"]);
  assert.deepEqual(card.props.metrics.map(metric => metric.value), [2, 3]);
});

test("no ready result in the selected project disables latest without hiding global results", () => {
  const { card, opened, buttons } = panel("project-A", "results", jobs.slice(0, 3));
  assert.equal(card.props.actionDisabled, true);
  card.props.onAction();
  assert.deepEqual(opened, []);
  assert.deepEqual(card.props.metrics.map(metric => metric.value), [0, 1]);
  assert.equal(buttons.length, 2);
});

test("reading and failed history cannot advertise cached results as the latest", () => {
  for (const state of ["reading", "failed"]) {
    const { card, opened, buttons } = panel("project-A", "results", jobs, zh, state);
    assert.deepEqual(card.props.metrics, []);
    assert.equal(card.props.actionDisabled, state === "reading");
    card.props.onAction();
    assert.deepEqual(opened, state === "failed" ? ["refresh"] : []);
    assert.equal(buttons.length, 4);
    if (state === "failed") assert.ok(renderToStaticMarkup(card).includes(zh.auditStatusOptions.failed));
  }
});

test("the global list identifies projects and allows explicit foreign and unlinked opens", () => {
  const { heading, buttons, opened } = panel("project-A", "results", jobs, zh);
  assert.ok(renderToStaticMarkup(heading).includes(zh.workflowCatalogFilterAllLabel));
  assert.deepEqual(buttons.map(button => button.props["data-workbench-history-job-id"]),
    ["job-0000-B", "job-0000-free", "job-0000-A", "job-0000-older"]);
  for (const [index, owner] of ["project-AB", zh.none, "project-A"].entries()) {
    const markup = renderToStaticMarkup(buttons[index]);
    assert.ok(markup.includes(zh.adminProjectId) && markup.includes(owner));
    buttons[index].props.onClick();
  }
  assert.deepEqual(opened, ["job-0000-B", "job-0000-free", "job-0000-A"]);
});

test("Jobs scopes its shortcut and counts too, but keeps the global list", () => {
  const { card, buttons, opened } = panel("project-A", "jobs");
  card.props.onAction();
  assert.deepEqual(opened, ["job-0000-pending"]);
  assert.deepEqual(card.props.metrics.map(metric => metric.value), [3, 1]);
  assert.equal(buttons.length, jobs.length);
});

test("without a selection the latest shortcut and totals remain library-wide", () => {
  const { card, opened } = panel(null);
  card.props.onAction();
  assert.deepEqual(opened, ["job-0000-B"]);
  assert.deepEqual(card.props.metrics.map(metric => metric.value), [4, 5]);
});
