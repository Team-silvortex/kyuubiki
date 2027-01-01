import { solverInput, toolFor, type Experiment } from "../../../../desktop-shared/src/harness-tools.ts";
import type { JobState } from "../api/fem-shared";
import type { WorkbenchStudyResult } from "./study-run-backend-service-core";
import { InvalidStudyResult } from "./history-result-kind.ts";
import { checkedStudyResult } from "./study-result-records.ts";
import { sameRecords } from "./same-records.ts";

type Data = Record<string,unknown>;

export class StudyResultMismatch extends Error {
  constructor(readonly trial?:number) {
    super("harness:result_mismatch");
  }
}

// UI-only material palettes are not submitted. Resolve references before
// comparing the physics, including masks, positions, loads and connectivity.
export function matchesExperiment(input:Experiment, raw:unknown) {
  const expected=solverInput(input);
  const model=raw as {kind?:unknown;nodes?:unknown;elements?:Data[];materials?:Data[]};
  if (model && typeof model==="object" && "kind" in model &&
      model.kind!==toolFor(input.tool,[input.tool]).kind) return false;
  if (!model || !sameRecords(expected.nodes,model.nodes) || !Array.isArray(model.elements) ||
      model.elements.length!==expected.elements.length) return false;
  const actual=model.elements.map(item=>{
    if (!item || typeof item!=="object") return null;
    const {material_id,...values}=item;
    if (material_id==null) return values;
    if (typeof material_id!=="string" || !material_id.trim() || !Array.isArray(model.materials) ||
        typeof values.youngs_modulus!=="number" || !(values.youngs_modulus>0) ||
        !Number.isFinite(values.youngs_modulus)) return null;
    const linked=model.materials.filter(m=>m?.id===material_id);
    if (linked.length!==1 || linked[0].youngs_modulus!==values.youngs_modulus) return null;
    return values;
  });
  return sameRecords(expected.elements,actual);
}

// A live response and a portable checkpoint must represent the same trial.
// A reader has no editor, and must not infer success just from matching IDs.
export function trialReadings(input:Experiment,job:JobState,raw:unknown) {
  const reading=raw as Data;
  if (!matchesExperiment(input,reading?.input)) return;
  const tool=toolFor(input.tool,[input.tool]);
  try {
    const checked=checkedStudyResult(job,raw as WorkbenchStudyResult);
    // Never silently reorder an already rendered result.
    if (checked.kind!==tool.kind || checked.result!==raw) return;
  } catch(error) {
    if (error instanceof InvalidStudyResult) return;
    throw error;
  }
  const nodes=reading.nodes as Data[];
  const probes=Object.keys(tool.probes);
  const metrics=Object.fromEntries(Object.keys(tool.quantities).map(k=>[k,reading[k]]));
  const readings=nodes.map(node=>probes.map(k=>node[k]));
  return {metrics,readings};
}
