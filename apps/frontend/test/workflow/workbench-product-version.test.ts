import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { productDisplayVersion } from "../../../desktop-shared/src/platform.ts";
import {
  KYUUBIKI_PRODUCT_VERSION,
  KYUUBIKI_PRODUCT_VERSION_LABEL,
} from "../../src/lib/product-version.ts";
import { WORKBENCH_LANGUAGE_PACK_TARGET_APP_VERSION } from "../../src/lib/workbench/helpers.ts";

test("frontend product identity follows the package manifest", async () => {
  const packageUrl = new URL("../../package.json", import.meta.url);
  const metadata = JSON.parse(await readFile(packageUrl, "utf8")) as { version: string };

  assert.equal(KYUUBIKI_PRODUCT_VERSION, metadata.version);
  const brandUrl = new URL("../../public/brand.json", import.meta.url);
  const brand = JSON.parse(await readFile(brandUrl, "utf8"));
  assert.equal(brand.releaseVersion, metadata.version);
  assert.equal(KYUUBIKI_PRODUCT_VERSION_LABEL, `${brand.releaseCodename} ${metadata.version}`);
  assert.equal(WORKBENCH_LANGUAGE_PACK_TARGET_APP_VERSION, metadata.version);
});

test("letter revisions only decorate the matching product version", () => {
  const releaseVersion = "3.10.6";
  assert.equal(productDisplayVersion(null), "");
  assert.equal(productDisplayVersion({ releaseVersion: "v3.10.6" }), releaseVersion);
  for (const suffix of "abcde") {
    const sourceRevision = `${releaseVersion}.${suffix}`;
    const brand = { releaseVersion, sourceRevision };
    assert.equal(productDisplayVersion(brand), sourceRevision);
    assert.equal(productDisplayVersion(brand, "3.10.7"), "3.10.7");
  }
  for (const sourceRevision of ["3.10.5.a", "3.10.6.f", "3.10.6.A", "3.10.6.aa", "3.10.6-a"]) {
    assert.equal(productDisplayVersion({ releaseVersion, sourceRevision }), releaseVersion);
  }
});

test("dev, stable export and lab export show their own identity without retargeting the stable package", async () => {
  const root = new URL("../../", import.meta.url);
  const read = async (p: string) => JSON.parse(await readFile(new URL(p, root), "utf8"));
  const { current_development_version: dev, current_source_revision: revision } =
    await read("../../docs/book-manifest.json");
  const stable = (await read("package.json")).version;
  const { releaseCodename } = await read("public/brand.json");
  const rc = (await read("../workbench-gui/src-tauri/tauri.lab-rc1.conf.json")).version;
  for (const [event, expectedLabel, expectedProduct] of [
    ["dev", dev === stable ? revision ?? dev : dev, stable],
    ["build", revision ?? stable, stable],
    ["build:lab-rc1", rc, rc],
  ]) {
    const output = execFileSync(process.execPath, ["--import", "./test/support/register-alias-loader.mjs", "--input-type=module", "-e", `
      import config from "./next.config.mjs";
      import { PHASE_DEVELOPMENT_SERVER, PHASE_PRODUCTION_BUILD } from "next/constants.js";
      delete process.env.NEXT_PUBLIC_KYUUBIKI_DEV_DISPLAY_VERSION;
      delete process.env.NEXT_PUBLIC_KYUUBIKI_LAB_VERSION;
      const phase = process.env.NODE_ENV === "development" ? PHASE_DEVELOPMENT_SERVER : PHASE_PRODUCTION_BUILD;
      Object.assign(process.env, config(phase).env);
      const v = await import("./src/lib/product-version.ts");
      console.log(JSON.stringify([v.KYUUBIKI_DISPLAY_VERSION_LABEL, v.KYUUBIKI_PRODUCT_VERSION]));
    `], { cwd: fileURLToPath(root), encoding: "utf8",
      env: { ...process.env, NODE_ENV: event === "dev" ? "development" : "production", npm_lifecycle_event: event } });
    assert.deepEqual(JSON.parse(output), [releaseCodename + " " + expectedLabel, expectedProduct], event);
  }
});
