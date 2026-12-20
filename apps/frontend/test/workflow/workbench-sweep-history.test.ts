import assert from "node:assert/strict";
import test from "node:test";
import { buildAdminResultRows, jobScopeFilter } from "../../src/lib/workbench/view-models.ts";
import { formatTime } from "../../src/lib/workbench/helpers.ts";
import type { JobState } from "../../src/lib/api/fem-shared.ts";

test("sweep history: one pass over jobs; preserve result order, full ID filtering and orphan handling", () => {
  let lookups = 0;
  const jobs: JobState[] = Array.from({ length: 3309 }, (_, i) => ({
    get job_id() { lookups++; return "job-" + i; },
    status: "completed", worker_id: null, progress: 1,
    project_id: i % 2 ? "Project-ONE" : "Project-TWO", model_version_id: "Version-" + i,
  }));
  const records = [{ job_id: "missing", result: {} },
    ...Array.from({ length: jobs.length }, (_, i) => ({ job_id: "job-" + (jobs.length - i - 1), result: {} }))];
  let formatted = 0;
  function select(p?: string, v?: string) {
    lookups = 0;
    formatted = 0;
    const rows = buildAdminResultRows({ records, jobs, matchesJob: jobScopeFilter(p, v),
      updatedAtLabel: () => { formatted++; return "now"; }, summaryLabel: () => "beam" });
    assert.ok(lookups <= jobs.length * 2);
    assert.equal(formatted, rows.length);
    return rows;
  }
  assert.deepEqual(select(" OnE ", "N-330").map(d => d.id), ["job-3307", "job-3305", "job-3303", "job-3301"]);
  const all = select("   ", "");
  assert.deepEqual(all.map(d => d.id), records.map(r => r.job_id));
  assert.equal(all[0].status, null);
  assert.equal(all[1].projectId, "Project-");
  assert.equal(all[1].modelVersionId, "Version-");
  assert.equal(select("missing").length, 0);
});

test("sweep history: formatter reuse does not pin the first language or change invalid timestamps", () => {
  const value = "2026-12-20T12:31:17.112Z";
  for (const [language, locale] of [["zh", "zh-CN"], ["en", "en-US"], ["ja", "ja-JP"],
    ["es", "es-ES"], ["de", "en-US"], ["zh", "zh-CN"]]) {
    const expected = new Intl.DateTimeFormat(locale, {
      month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
    }).format(new Date(value));
    assert.equal(formatTime(value, language), expected);
    assert.equal(formatTime("invalid", language), "invalid");
    assert.equal(formatTime(undefined, language), "--");
  }
});
