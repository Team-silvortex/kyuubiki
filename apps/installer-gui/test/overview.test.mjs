import test from "node:test";
import assert from "node:assert/strict";
import { installerLanguageOptions } from "../ui/installer-shell-copy.js";
import { installerOverviewCopy } from "../ui/installer-overview-copy.js";
import { inventoryReader, packageInventory, runtimeInventory } from "../ui/installer-overview.js";

test("Installer overview covers the desktop language list including loading and failure states", () => {
  for (const { value } of installerLanguageOptions) {
    const labels = installerOverviewCopy(value);
    assert.ok(Object.values(labels).every(text => text?.trim()), value);
    if (value !== "en") assert.notEqual(labels.overview, "Overview", value);
    assert.equal(new Set([labels.empty, labels.unavailable, labels.loading]).size, 3);
  }
});

test("only confirmed local runtime versions and explicit file status count as inventory", () => {
  assert.equal(runtimeInventory({ installed_versions: [], active_version: null }), true);
  assert.equal(runtimeInventory({ installed_versions: ["a"], active_version: "b" }), false);
  assert.equal(runtimeInventory({ installed_versions: ["a"], previous_version: "b" }), false);
  assert.equal(packageInventory({ artifacts: [] }), true);
  assert.equal(packageInventory({ artifacts: [{ product: "Hub", platform: "macos", kind: "app", exists: "false" }] }), false);
  assert.equal(packageInventory({ artifacts: [null] }), false);
});

test("late startup success or failure cannot replace a newer inventory on either page", async () => {
  const pending = [];
  const details = [];
  const overview = [];
  const refresh = inventoryReader(
    () => new Promise((resolve, reject) => pending.push({ resolve, reject })),
    runtimeInventory, value => details.push(value), value => overview.push(value),
  );
  const oldRead = refresh();
  const oldFailure = refresh();
  const next = refresh();
  const current = { installed_versions: ["b"], active_version: "b" };
  pending[2].resolve(current);
  await next;
  pending[0].resolve({ installed_versions: ["a"] });
  pending[1].reject(new Error("old failure"));
  await Promise.all([oldRead, oldFailure]);
  assert.deepEqual(details, [current]);
  assert.deepEqual(overview, [undefined, undefined, undefined, current]);
  const broken = refresh();
  pending[3].resolve(null);
  await assert.rejects(broken, /Invalid installer inventory/);
  assert.equal(details.at(-1), null);
  assert.equal(overview.at(-1), null);
});
