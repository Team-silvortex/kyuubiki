import assert from "node:assert/strict";
import test from "node:test";

import { defaultThermalFrame2d } from "../../src/components/workbench/workbench-defaults.ts";
import { buildStudyModelPayload, exportProjectBundle } from "../../src/lib/models/modeler-export.ts";
import { parsePlaygroundModel } from "../../src/lib/models/model-import.ts";
import { exportProjectBundleZip, parseProjectBundleFile } from "../../src/lib/projects/project-format.ts";
import { editSection, sectionAssets } from "../../src/lib/workbench/section-library.ts";
import { editSelectionSets, selectionSets } from "../../src/lib/workbench/selection-sets.ts";

test("section assets: .kyuubiki archive preserves independent saved and working profiles and their references", async () => {
  const profile = { shape: "i", width: 80, height: 160, flange: 10, web: 6, rotated: false } as const;
  const kind = "thermal_frame_2d";
  const frame = editSection(defaultThermalFrame2d, [0, 2], "thermalFrame",
    { kind: "create", name: "Columns", profile });
  const original = editSelectionSets(frame, { op: "create", name: "Supports", target: { kind: "member", indices: [0, 2] } });
  const renamed = editSelectionSets(original, { op: "rename", name: "Supports", nextName: "Uprights" });
  const working = editSection(renamed, [2], "thermalFrame",
    { kind: "update", id: 1, name: "Columns", profile: { ...profile, height: 180 } });
  assert.equal(selectionSets(working)[0].name, "Uprights");
  const serialize = (thermalFrame: typeof original) => buildStudyModelPayload(kind, {
    name: "Portal", material: "210", youngsModulusGpa: 210, thermalFrame,
  });
  const date = "2026-12-12T00:00:00.000Z";
  const project = { name: "Frame A", project_id: "p1", inserted_at: date, updated_at: date };
  const payload = serialize(original);
  const model = { ...project, model_id: "m1", kind, payload, model_schema_version: String(payload.model_schema_version) };
  const bundle = exportProjectBundle({
    project, models: [model], activeModelId: model.model_id, activeVersionId: "v1",
    modelVersions: [{ ...model, version_id: "v1", version_number: 1 }],
    workspaceSnapshot: serialize(working),
  }, "compact");
  const zip = await exportProjectBundleZip(bundle);
  const reopened = await parseProjectBundleFile(new File([zip], "portal.kyuubiki"));
  for (const [data, expected] of [
    [reopened.workspace_snapshot, working], [reopened.models[0].payload, original],
    [reopened.model_versions[0].payload, original],
  ] as const) {
    const parsed = parsePlaygroundModel(JSON.stringify(data));
    assert.ok(parsed.kind === kind);
    assert.deepEqual(sectionAssets(parsed.model), sectionAssets(expected));
    assert.deepEqual(selectionSets(parsed.model), selectionSets(expected));
    assert.deepEqual(parsed.model.elements, expected.elements);
    assert.doesNotMatch(JSON.stringify(parsed.model), /section_library|selection_sets|Columns|Supports|Uprights/);
  }
});
