import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parsePlaygroundModel } from "../../src/lib/models/model-import.ts";
import { createCaseSeries, type WithCaseSolver } from "../../src/lib/workbench/load-case-series.ts";
import { createBeamSweep } from "../../src/lib/workbench/beam-design-series.ts";
import { beamPilotPlan, isPilotSample } from "../../src/lib/workbench/beam-pilot.ts";
import { planBeamDesigns } from "../../src/lib/workbench/beam-design-plan.ts";
import { beamPilotCopy } from "../../src/components/workbench/model/beam-pilot-copy.ts";
import { beamDesignCopy } from "../../src/components/workbench/model/beam-design-copy.ts";
import { WORKBENCH_MAINSTREAM_LANGUAGE_PACK_LOCALES as locales } from "../../src/components/workbench/workbench-language-pack-catalog.ts";

test("pilot: every beam language includes consent, status, failure and cancellation copy", () => {
  const english = beamPilotCopy("en");
  for (const language of ["en", "zh", "ja", "es", ...locales.map(item => item.language)]) {
    const text = beamPilotCopy(language);
    assert.match(text.consent, /API/);
    assert.match(text.cancelled, /API|模型请求|模型請求/);
    assert.ok(Object.values(text).every(value => value.trim().length > 0), language);
    if (language !== "en") {
      assert.notEqual(beamDesignCopy(language).title, beamDesignCopy("en").title, language);
      for (const key of Object.keys(english) as (keyof typeof english)[]) {
        assert.notEqual(text[key], english[key], language + ":" + key);
      }
    }
  }
  assert.deepEqual(beamPilotCopy("unlisted"), english);
});

const sample = readFileSync(new URL("../../public/models/cantilever-load-sweep.json", import.meta.url), "utf8");
function beam(text = sample) {
  const model = parsePlaygroundModel(text);
  assert.ok(model.kind === "beam_1d");
  return model.model;
}
const point = (width_um: number, thickness_um: number) => ({ width_um, thickness_um });
const probes = { a: point(12839, 5000), b: point(12002, 4720), inside: point(13200, 4975), control: point(12838, 5000) };

test("pilot: only four bounded dimensions cross from the model, with the same axes as the SDK", () => {
  const plan = beamPilotPlan(probes);
  assert.deepEqual(plan.widthsMm, [12.002, 12.838, 12.839, 13.2]);
  assert.deepEqual(plan.thicknessesMm, [4.72, 4.975, 5]);
  assert.deepEqual(plan.uncertainty, { widthMm: 0.025, thicknessMm: 0.025, modulusPct: [3, 5], loadPct: 10 });
  assert.equal(plan.maxStressMPa, 15);
  assert.equal(plan.maxDisplacementMm, 1);
  assert.equal(planBeamDesigns(beam(), plan).jobs, 144);
  assert.equal(planBeamDesigns(beam(), beamPilotPlan({ ...probes, control: point(12838, 4897) })).jobs, 192);
  for (const bad of [null, [], { ...probes, endpoint: "other" }, { ...probes, inside: point(13200, 4976) },
    { ...probes, control: probes.a }, { ...probes, a: point(12000.5, 3000) }, { ...probes, a: point(12000, Infinity) },
    { ...probes, a: { ...probes.a, load: 77 } }, { ...probes, b: point(11999, 3000) },
    { ...probes, b: { width_um: "12000", thickness_um: 4000 } }]) assert.throws(() => beamPilotPlan(bad));
});

test("pilot: the file name cannot authorize a changed load, span or support", () => {
  assert.ok(isPilotSample(beam()));
  const json = JSON.parse(sample);
  json.load_cases.entries[1].conditions[1].load_y = -22;
  assert.equal(isPilotSample(beam(JSON.stringify(json))), false);
  for (const edit of [{ x: 0.25 }, { fix_y: true }, { load_y: -4 }]) {
    const input = beam();
    Object.assign(input.nodes[2], edit);
    assert.equal(isPilotSample(input), false);
  }
});

test("pilot: cancel, takeover, input changes, duplicate request and new manual solve fence late proposals", async () => {
  for (const change of ["cancel", "detach", "edit", "replace", "manual"]) {
    const input = beam(), parent = createCaseSeries("beam_1d", input);
    const detach = parent.attach(), sweep = createBeamSweep(parent);
    let dispatched = 0;
    const solve: WithCaseSolver = async () => { dispatched++; };
    const controller = new AbortController();
    let deliver!: (proposal: typeof probes) => void;
    const reply = new Promise<typeof probes>(resolve => { deliver = resolve; });
    const work = sweep.pilot(solve, () => reply, controller.signal);
    await assert.rejects(sweep.pilot(solve, async () => probes, controller.signal), /busy/);
    if (change === "cancel") controller.abort();
    if (change === "detach") { detach(); sweep.dispose(); }
    if (change === "edit") input.nodes[2].load_y = -99;
    if (change === "replace") { sweep.dispose(); parent.attach(); }
    if (change === "manual") await sweep.start(solve, beamPilotPlan(probes));
    deliver(probes);
    await assert.rejects(work, /cancelled|stale/);
    assert.equal(dispatched, change === "manual" ? 1 : 0);
    if (change === "edit") assert.equal(input.nodes[2].load_y, -99);
    sweep.dispose();
    detach();
  }
});
