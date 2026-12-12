import assert from "node:assert/strict";
import test from "node:test";
import { installerLanguageOptions } from "../ui/installer-shell-copy.js";
import { installerWizardCopy } from "../ui/installer-wizard-copy.js";
import { createSetupProgress } from "../ui/installer-wizard.js";

function finish(progress, action, result = "completed") {
  progress.action(action, "running");
  progress.action(action, result);
}

test("wizard navigation and configuration states cover every Installer language", () => {
  for (const { value } of installerLanguageOptions) {
    const copy = installerWizardCopy(value);
    assert.equal(new Set(Object.values(copy)).size, 6, value);
    assert.ok(Object.values(copy).every(label => label?.trim()), value);
    if (value !== "en") assert.notDeepEqual(copy, installerWizardCopy("en"), value);
  }
});

test("only a read-back profile can pass validation; failures revoke downstream progress", () => {
  const progress = createSetupProgress();
  progress.read(null, assert.fail, true);
  finish(progress, "validate-env");
  finish(progress, "bootstrap");
  assert.equal(progress.stage, "draft");
  progress.action("write-env", "running");
  progress.read({ deployment_mode: "local" }, () => {});
  progress.action("write-env", "completed");
  assert.equal(progress.stage, "saved");
  finish(progress, "validate-env");
  finish(progress, "bootstrap", "failed");
  assert.equal(progress.stage, "validated");
  finish(progress, "bootstrap");
  finish(progress, "wizard-start-active", "failed");
  assert.equal(progress.stage, "prepared");
  finish(progress, "wizard-start-active");
  assert.equal(progress.stage, "started");
  finish(progress, "service-status");
  assert.equal(progress.stage, "started");
  finish(progress, "service-stop");
  assert.equal(progress.stage, "prepared");
  finish(progress, "validate-env", "failed");
  assert.equal(progress.stage, "saved");
  assert.equal(progress.prepared, false);
});

test("late startup, write and validation receipts cannot overwrite or approve newer edits", () => {
  const progress = createSetupProgress();
  progress.edit();
  assert.equal(progress.read({}, assert.fail, true), false);
  progress.action("write-env", "running");
  progress.edit();
  assert.equal(progress.read({}, assert.fail), false);
  progress.action("write-env", "completed");
  assert.equal(progress.stage, "draft");
  progress.action("reload-env", "running");
  progress.read({}, () => {});
  progress.action("reload-env", "completed");
  progress.action("validate-env", "running");
  progress.action("validate-env", "blocked");
  assert.ok(progress.busy);
  progress.edit();
  progress.action("validate-env", "completed");
  assert.equal(progress.stage, "draft");
  assert.equal(progress.busy, false);
});
