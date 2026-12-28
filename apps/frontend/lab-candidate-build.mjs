import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const file = (name) => new URL(name, import.meta.url);
const read = (name) => JSON.parse(readFileSync(file(name), "utf8"));
export function developmentVersion() {
  return read("../../docs/book-manifest.json").current_development_version;
}
export function candidateVersion() {
  const { version } = read("../workbench-gui/src-tauri/tauri.lab-rc1.conf.json");
  // The pinned candidate can lag the development badge without changing its artifact identity.
  if (typeof version !== "string" || !/^\d+\.\d+\.\d+$/.test(version)) {
    throw new Error("Expected a numeric lab candidate version in the Tauri configuration");
  }
  return version;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const brand = read("./public/brand.json");
  brand.releaseVersion = candidateVersion();
  delete brand.sourceRevision;
  writeFileSync(file("./out-lab-rc1/brand.json"), JSON.stringify(brand, null, 2) + "\n");
}
