import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { regressionReportCopy, regressionReportSummary } from "../ui/regression-report.js";

test("a missing or incomplete check is not a zero or a pass", () => {
  const missing = regressionReportSummary(null);
  assert.equal(missing.status, "unavailable");
  assert.equal(missing.total, null);
  assert.equal(missing.warnings, null);
  assert.equal(missing.failures, null);
  assert.equal(missing.catalog, "");
  assert.deepEqual(missing.reasons, []);
  const incomplete = regressionReportSummary({ lanes: [{ id: "pending" }], warning_lane_count: 0 });
  assert.equal(incomplete.status, "unknown");
  assert.equal(incomplete.total, 1);
  assert.equal(incomplete.warnings, 0);
  assert.equal(incomplete.failures, null);
});

test("the recorded verdict stands even without reasons; only real diagnostics are shown", () => {
  const failed = regressionReportSummary({ overall_gate_status: "fail", lanes: [{ gate_status: "fail" }] });
  assert.equal(failed.kind, "danger");
  assert.equal(failed.failures, 1);
  assert.equal(failed.warnings, 0);
  assert.deepEqual(failed.reasons, []);
  const warning = regressionReportSummary({
    overall_gate_status: "warn",
    catalog_path: "  catalog.json ",
    lanes: [
      { title: "Library", gate_status: "warn", gate_reasons: ["  slower ", null, ""] },
      { id: "files", gate_status: "warn", reasons: ["unavailable"] },
    ],
  });
  assert.deepEqual(warning.reasons, ["Library: slower", "files: unavailable"]);
  assert.equal(warning.warnings, 2);
  assert.equal(warning.catalog, "catalog.json");
});

test("all desktop locales distinguish a warning from a failed check", () => {
  const file = new URL("../../../config/localization/mainstream-language-pack-locales.json", import.meta.url);
  const { locales } = JSON.parse(readFileSync(file, "utf8"));
  for (const language of ["en", "zh", "ja", "es", ...locales.map(locale => locale.language)]) {
    const copy = regressionReportCopy(language);
    assert.ok(Object.values(copy).every(value => value.trim()), language);
    assert.notEqual(copy.warning, copy.failure, language);
    if (language !== "en") assert.notDeepEqual(copy, regressionReportCopy("en"), language);
  }
  assert.deepEqual(regressionReportCopy("unlisted"), regressionReportCopy("en"));
});
