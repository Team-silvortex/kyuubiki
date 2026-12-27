import assert from "node:assert/strict";
import { invoke } from "./workbench-ui-project-fixture.shared.mjs";

export const field = (page, key) => page.locator("[data-case-" + key + "]");
export const list = page => invoke(page, "state/listLoadCases");

export async function previewFields(page, kind, inputs) {
  const stage = page.locator('[data-workbench-viewport="stage"]');
  const mode = name => page.locator('[data-case-mode="' + name + '"]');
  const legend = field(page, "viewport").locator("output");
  const step = page.locator('[data-case-step="1"]');
  const view = field(page, "view");
  const spatial = kind === "truss_3d";
  const shift = () => stage.evaluate(el => Number(el.querySelectorAll(".node-deformed")[2].getAttribute("cx"))
    - Number(el.querySelectorAll(".node-base")[2].getAttribute("cx")));
  const color = () => stage.locator(".bar--base").first().evaluate(el => el.style.stroke);
  await field(page, "preview").first().click();
  await mode("deformation").waitFor({ timeout: 5000 });
  await page.locator('[data-case-source="model"]').waitFor({ state: "attached", timeout: 5000 });
  assert.equal(await view.inputValue(), "额定");
  const factor = await legend.getAttribute("data-case-scale");
  assert.ok(Number(factor) > 0);
  const delta = spatial ? 0 : await shift();
  if (spatial) assert.match(await stage.innerText(), /deformed x/);
  else assert.ok(delta > 0);
  await step.click();
  assert.equal(await view.inputValue(), "双倍");
  assert.equal(await legend.getAttribute("data-case-scale"), factor);
  if (!spatial) assert.ok(Math.abs(await shift() - 2 * delta) < 1e-3);
  await view.selectOption("反向");
  if (!spatial) assert.ok(Math.abs(await shift() + 3 * delta) < 1e-3);
  await mode("stress").click();
  assert.ok(Math.abs(Number(await legend.getAttribute("data-case-scale")) - 3e6) < 1e-5);
  assert.equal(await stage.locator(".bar--deformed-truss").count(), 0);
  if (spatial) {
    assert.doesNotMatch(await stage.innerText(), /deformed x/);
    await stage.locator('[data-truss3d-element="0"]').hover();
    const readout = stage.locator("[data-workbench-3d-readout]");
    const checkMember = async (stress, axial) => {
      await readout.getByText(`stress ${stress.toExponential(5)} Pa`, { exact: true }).waitFor({ timeout: 5000 });
      assert.equal(await readout.getByText(`axial ${axial.toExponential(5)} N`, { exact: true }).count(), 1);
    };
    await checkMember(-3e6, -3000);
    await invoke(page, "state/previewLoadCase", { name: "双倍", field: "stress" });
    await checkMember(2e6, 2000);
    await invoke(page, "state/previewLoadCase", { name: "反向", field: "stress" });
    await checkMember(-3e6, -3000);
  } else {
    assert.equal(await color(), kind === "frame_2d" ? "rgb(255, 121, 44)" : "rgb(73, 153, 255)");
    assert.match(await stage.locator(".node-base title").last().textContent(), /ux -3\.0000e-5/);
    assert.match(await stage.locator(".bar--base title").first().textContent(),
      kind === "frame_2d" ? /σₘₐₓ 3\.0000e\+6 Pa/ : /σ -3\.0000e\+6 Pa/);
  }
  await step.click();
  assert.equal(await view.inputValue(), "额定");
  const snapshot = await list(page);
  assert.deepEqual(snapshot.progress.preview, { name: "额定", field: "stress", jobId: "case-1" });
  if (!spatial) assert.equal(await color(), "rgb(236, 198, 177)");
  await compareViews(page, kind, stage);
  await field(page, "exit").click();
  assert.equal(await page.locator('[data-case-source="model"]').count(), 0);
  assert.equal(await view.inputValue(), "");
  assert.equal((await list(page)).progress.preview, null);
  await invoke(page, "state/previewLoadCase", { name: "双倍", field: "deformation", token: snapshot.token });
  await page.waitForFunction(() => document.querySelector("[data-case-view]")?.value === "双倍");
  await invoke(page, "state/previewLoadCase", { name: null });
  assert.equal(inputs.length, 3, "view switches must not submit new jobs");
}

async function compareViews(page, kind, stage) {
  const preview = async () => (await list(page)).progress.preview;
  const spatial = kind === "truss_3d", frame = kind === "frame_2d";
  await field(page, "split").click();
  assert.equal(await field(page, "peer").inputValue(), "双倍");
  await field(page, "peer").selectOption("反向");
  const pair = await preview();
  assert.deepEqual(pair.comparison, { name: "反向", jobId: "case-3", mode: "split" });
  await assert.rejects(invoke(page, "state/previewLoadCase",
    { name: pair.name, compareWith: pair.name, mode: "difference" }), /same_case/);
  assert.deepEqual(await preview(), pair, "rejected request must leave the comparison visible");
  const panes = stage.locator("[data-case-pane]");
  assert.equal(await panes.count(), 2);
  const ids = await panes.locator("defs [id]").evaluateAll(items => items.map(item => item.id));
  assert.equal(new Set(ids).size, ids.length, "split views must not share SVG definitions");
  if (spatial) {
    const svg = panes.last().locator("svg");
    const projected = () => panes.locator('[data-truss3d-node="2"]').evaluateAll(nodes =>
      nodes.map(n => [n.getAttribute("cx"), n.getAttribute("cy")]));
    const before = await projected();
    await svg.press("ArrowLeft");
    const after = await projected();
    assert.equal(after.length, 2);
    assert.deepEqual(after[0], after[1]);
    assert.notDeepEqual(before, after, "panning B also moves A");
  } else {
    const firstColors = await panes.evaluateAll(items => items.map(item => item.querySelector(".bar--base").style.stroke));
    assert.deepEqual(firstColors, ["rgb(236, 198, 177)", frame ? "rgb(255, 121, 44)" : "rgb(73, 153, 255)"]);
  }
  await field(page, "difference").click();
  const { delta } = (await preview()).comparison;
  assert.ok(Math.abs(delta.displacement - 4e-5) < 1e-14);
  assert.ok(Math.abs(delta.stress - (frame ? 2e6 : -4e6)) < 1e-5);
  assert.equal(await panes.count(), 0);
  assert.equal(await field(page, "marker").getAttribute("data-case-marker"), delta.member);
  assert.equal(await stage.locator(".load-glyph,.support-glyph").count(), 0);
  await field(page, "swap").click();
  assert.equal(await field(page, "view").inputValue(), "反向");
  assert.equal(await field(page, "peer").inputValue(), "额定");
  assert.equal((await preview()).comparison.delta.stress, -delta.stress);
  await page.locator('[data-case-mode="deformation"]').click();
  assert.equal(await field(page, "marker").getAttribute("data-case-marker"), "n2");
  if (!spatial) {
    assert.match(await stage.locator(".node-base title").last().textContent(), /Δux 4\.0000e-5/);
    assert.equal(await stage.locator("linearGradient[id^=caseMovement]").count(), 2);
  }
  await invoke(page, "state/previewLoadCase", { name: "额定", compareWith: "反向", mode: "split", field: "deformation" });
  await page.locator('[data-case-layout="split"]').waitFor({ timeout: 5000 });
  if (!spatial) {
    const offsets = await panes.evaluateAll(items => items.map(item =>
      Number(item.querySelectorAll(".node-deformed")[2].getAttribute("cx")) -
      Number(item.querySelectorAll(".node-base")[2].getAttribute("cx"))));
    assert.ok(offsets[0] > 0 && Math.abs(offsets[1] + 3 * offsets[0]) < 1e-3);
  }
  await field(page, "split").click();
  assert.equal((await preview()).comparison, undefined);
}
