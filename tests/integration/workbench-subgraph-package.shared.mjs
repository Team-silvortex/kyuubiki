import { readFile } from "node:fs/promises";

export async function exportWorkflowPackage(page, builder) {
  const menu = builder.locator('[data-workflow-builder-tools="secondary"]');
  await menu.locator("summary").click();
  const [download] = await Promise.all([
    page.waitForEvent("download"), menu.getByRole("menuitem", { name: "Export Graph JSON" }).click({ timeout: 4000 }),
  ]);
  return { name: download.suggestedFilename(), mimeType: "application/json", buffer: await readFile(await download.path()) };
}

export async function rampPackage(parameters) {
  await import("../../apps/frontend/test/support/register-alias-loader.mjs");
  const { prepareGroup, saveGroup } = await import("../../apps/frontend/src/components/workbench/workflow/subgraph/operations.ts");
  const { buildWorkflowPackage } = await import("../../apps/frontend/src/components/workbench/workflow/workbench-workflow-package.ts");
  const { graph: ramp } = JSON.parse(await readFile(new URL("../../sdks/rust/fixtures/load-ramp.workflow.json", import.meta.url)));
  const group = prepareGroup(ramp, ["narrow", "thin"], "Thin bar");
  group.parameters = parameters ?? [{ name: "Area factor", node: "narrow", path: ["rules", "0", "scale"] }];
  const graph = saveGroup(ramp, group);
  const payload = buildWorkflowPackage({
    workflow: { id: graph.id, graph, name: "Load ramp", summary: "Three rounds", version: "1.0.0",
      entry_inputs: [], output_artifacts: [] }, graph,
  });
  return { name: "ramp.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(payload)) };
}
