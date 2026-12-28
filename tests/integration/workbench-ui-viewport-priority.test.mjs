import assert from "node:assert/strict";
import { test } from "node:test";
import { assertPeerChoices } from "./peer-choice-geometry.shared.mjs";
import { installProjectWorkbenchTestHooks, usingWorkbench, openWorkbench, invoke } from "./workbench-ui-project-fixture.shared.mjs";

installProjectWorkbenchTestHooks();

test("solid load fields adapt to the dock without hiding a pending edit", { timeout: 90_000 }, async () => {
  await usingWorkbench(async page => {
    await page.setViewportSize({ width: 1366, height: 820 });
    await openWorkbench(page);
    await page.evaluate(() => window.__kyuubikiPwdt.openSidebar("model"));
    await page.evaluate(() => window.__kyuubikiPwdt.openTabs({ modelTab: "tools", modelToolsPage: "generate" }));
    const card = page.locator("[data-solid-face-card]");
    const header = card.locator(":scope > summary");
    await header.press("Enter");
    const kind = card.getByLabel("Load type");
    const geometry = () => card.locator("form").evaluate(form => ({
      width: form.clientWidth,
      overflow: form.scrollWidth - form.clientWidth,
      rows: [...form.querySelectorAll("input")].map(input => {
        const { y, width } = input.getBoundingClientRect();
        return { y, width };
      }),
    }));
    await kind.waitFor();
    const action = locator => locator.evaluate(button => {
      const { backgroundColor, backgroundImage, color } = getComputedStyle(button);
      return { backgroundColor, backgroundImage, color };
    });
    const primary = await action(page.locator('[data-workbench-research-action="run"]'));
    assert.equal(primary.backgroundImage, "none");
    assert.notEqual(primary.backgroundColor, "rgba(0, 0, 0, 0)");
    assert.deepEqual(await action(card.locator("form button[type=submit]")), primary);
    const narrow = await geometry();
    assert.ok(narrow.overflow <= 1);
    assert.equal(new Set(narrow.rows.map(row => row.y)).size, 3);
    assert.ok(narrow.rows.every(row => row.width > narrow.width / 2));
    await kind.selectOption("pressure");
    const pressure = card.getByRole("spinbutton", { name: "Normal pressure (Pa)" });
    await pressure.fill("700");
    const single = await geometry();
    assert.equal(single.rows.length, 1);
    assert.ok(single.rows[0].width >= single.width - 1);
    assert.ok(await kind.isDisabled());
    await page.setViewportSize({ width: 390, height: 820 });
    assert.equal(await pressure.inputValue(), "700");
    assert.ok((await geometry()).overflow <= 1);
    await card.getByRole("button", { name: "Discard edit" }).click();
    assert.equal(await kind.inputValue(), "force");
    const stacked = await geometry();
    assert.equal(stacked.rows.length, 3);
    assert.equal(new Set(stacked.rows.map(row => row.y)).size, 1);
    assert.ok(stacked.overflow <= 1);
    await card.locator("[data-solid-automation] > summary").press("Enter");
    assert.ok(await card.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  });
});

test("module strip reclaims horizontal space; dock switches preserve editor state and picking geometry", { timeout: 90_000 }, async () => {
  await usingWorkbench(async page => {
    await page.setViewportSize({ width: 1366, height: 820 });
    await openWorkbench(page);
    await page.evaluate(() => window.__kyuubikiPwdt.buildParametricTruss2d({ bays: 4, span: 12, height: 2, loadY: -800 }));
    const left = page.locator('[data-workbench-toggle-dock="sidebar"]');
    const right = page.locator('[data-workbench-toggle-dock="inspector"]');
    const generator = page.locator(".workspace-sidebar input:visible").first();
    await generator.waitFor();
    const original = await checkViewport(page, "docked");
    assert.ok(original.panel.width > 900, JSON.stringify(original));
    const rail = await page.locator(".app-rail").boundingBox();
    assert.ok(rail.y + rail.height <= original.panel.y && rail.height < 60);
    const scene = page.locator('svg[aria-label="2d line response"]');
    const clipped = await scene.evaluate(svg => {
      const clip = svg.querySelector("#viewportClipTruss rect").getBBox();
      const inverse = svg.getScreenCTM().inverse();
      return [...svg.querySelectorAll(".node-base,.node-label,.load-glyph,.support-glyph")].filter(node => {
        const r = node.getBoundingClientRect();
        const start = new DOMPoint(r.left, r.top).matrixTransform(inverse);
        const end = new DOMPoint(r.right, r.bottom).matrixTransform(inverse);
        return start.y < clip.y || start.x < clip.x || end.y > clip.y + clip.height || end.x > clip.x + clip.width;
      }).map(node => node.outerHTML);
    });
    assert.deepEqual(clipped, []);
    assert.ok(await scene.locator("path.load-glyph").count() > 0);
    assert.ok(await scene.locator(".support-glyph line").count() > 0);
    if (process.env.KYUUBIKI_EDITOR_SCREENSHOT) await page.screenshot({ path: process.env.KYUUBIKI_EDITOR_SCREENSHOT });
    await generator.fill("6");
    await left.click();
    assert.equal(await generator.isVisible(), false);
    await right.press("Space");
    assert.equal(await right.getAttribute("aria-pressed"), "false");
    const expanded = await checkViewport(page, "both docks hidden");
    assert.ok(expanded.panel.width > original.panel.width + 380);
    await page.locator('[aria-label="workbench-rail:model"]').click();
    assert.equal(await generator.inputValue(), "6");
    assert.equal(await right.getAttribute("aria-pressed"), "false");
    await left.click();
    await invoke(page, "nav/setSidebarSection", { section: "system" });
    await page.locator('[data-workbench-system-sidebar="root"]').waitFor({state:"visible"});
    await page.locator('[data-workbench-layout-reset="true"]').click();
    assert.equal(await right.getAttribute("aria-pressed"), "true");
    assert.ok(Math.abs((await checkViewport(page, "layout restored")).panel.width - original.panel.width) < 2);
    await page.setViewportSize({ width: 390, height: 844 });
    await left.waitFor({state:"detached"});
    assert.ok(await page.locator(".workspace-sidebar").isVisible());
  });
});

async function checkViewport(page, label) {
  await page.waitForFunction(() => {
    const stage = document.querySelector('[data-workbench-viewport="stage"]');
    return parseFloat(stage?.style.getPropertyValue("--workbench-fit-width") || "0") > 0;
  });
  // Wait for the resize observer's next frame after toggling a dock.
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const sizes = await page.evaluate(() => {
    const rect = (element) => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return { x, y, width, height };
    };
    const stage = document.querySelector('[data-workbench-viewport="stage"]');
    const svg = stage.querySelector(".viewport-svg");
    return {
      stage: rect(stage), svg: rect(svg), panel: rect(document.querySelector('[data-workbench-panel="viewport"]')),
      frame: rect(svg.querySelector(".viewport-frame")), main: rect(document.querySelector(".workspace-main")),
      report: rect(document.querySelector(".console-panel")),
      horizontalOverflow: stage.scrollWidth - stage.clientWidth,
      verticalOverflow: stage.scrollHeight - stage.clientHeight,
    };
  });
  for (const [inner, outer] of [[sizes.svg, sizes.stage], [sizes.frame, sizes.stage], [sizes.stage, sizes.panel]]) {
    assert.ok(inner.x >= outer.x - 1 && inner.y >= outer.y - 1 &&
      inner.x + inner.width <= outer.x + outer.width + 1 &&
      inner.y + inner.height <= outer.y + outer.height + 1, `${label}: clipped geometry ${JSON.stringify(sizes)}`);
  }
  assert.ok(sizes.svg.width > 100 && sizes.svg.height > 50, `${label}: unusable surface`);
  assert.ok(Math.abs(sizes.svg.width / sizes.svg.height - 980 / 460) < 0.02, `${label}: distorted picking surface`);
  assert.ok(sizes.horizontalOverflow <= 1 && sizes.verticalOverflow <= 1, `${label}: viewport needs scrolling`);
  return sizes;
}

for (const [width, height] of [[1470, 820], [1280, 720], [1100, 620], [900, 900], [390, 844]]) {
  test(`Workbench prioritizes the full model at ${width}x${height}, including auxiliary expansion`, { timeout: 90_000 }, async () => {
    await usingWorkbench(async (page) => {
      await page.setViewportSize({ width, height });
      await openWorkbench(page);
      await page.evaluate(() => window.__kyuubikiPwdt.buildParametricTruss2d({ bays: 4, span: 12, height: 2, loadY: -800 }));
      for (const section of ["model", "store", "system"]) {
        await invoke(page, "nav/setSidebarSection", { section });
        const sizes = await checkViewport(page, `${width} ${section}`);
        assert.ok(sizes.report.height <= 56, `Report stole the viewport: ${JSON.stringify(sizes)}`);
        assert.ok(sizes.stage.height >= sizes.main.height * 0.65, `Primary view is not dominant: ${JSON.stringify(sizes)}`);
      }
      const report = page.locator('[data-workbench-report-toggle="true"]');
      await report.click();
      assert.equal(await report.getAttribute("aria-expanded"), "true");
      await checkViewport(page, `${width} report open`);
      await report.click();
      const diagnostics = page.locator('[data-workbench-render-details="true"]');
      assert.equal(await diagnostics.getAttribute("open"), null);
      assert.ok(await diagnostics.evaluate(el => el.parentElement.classList.contains("panel-head")));
      assert.doesNotMatch(await diagnostics.locator("summary").innerText(), /stable|\d+\s*\/\s*\d+/i);
      assert.equal(await page.locator(".canvas-panel > .panel-head").getByText("ready", { exact: true }).count(), 0);
      assert.equal(await page.locator(".workspace-inspector > .panel-head").getByText("ready", { exact: true }).count(), 0);
      await diagnostics.locator("summary").press("Enter");
      await diagnostics.locator(".viewport-render-bar__meta").waitFor();
      assert.match(await diagnostics.locator(".viewport-render-bar__meta").innerText(), /\d+\s*\/\s*\d+/);
      await assertPeerChoices(diagnostics.locator(".button-row"), 4);
      await diagnostics.getByRole("button", { name: "Full", exact: true }).click();
      const open = await checkViewport(page, `${width} diagnostics open`);
      const region = await diagnostics.boundingBox();
      assert.ok(region && region.y + region.height <= open.stage.y + 1, "diagnostics must not cover the view");
      await diagnostics.locator("summary").click();
      const primaryTab = page.locator('[data-workbench-inspector-tab-target="status"]');
      if (await primaryTab.isVisible()) {
        await assertPeerChoices(primaryTab.locator(".."), 3);
        await assertPeerChoices(page.locator("[data-workbench-inspector-navigation]:visible"), 2);
      }
      const heights = await page.locator('[data-workbench-inspector-tab-target]').evaluateAll(buttons => buttons.map(button => button.getBoundingClientRect().height));
      assert.ok(heights.every(value => value <= 60), `Inspector tabs stretched: ${heights}`);
    });
  });
}

test("Workbench fits axial, plane and 3D surfaces after live window resizing", { timeout: 90_000 }, async () => {
  await usingWorkbench(async (page) => {
    await openWorkbench(page);
    for (const kind of ["axial_bar_1d", "heat_plane_quad_2d", "truss_3d"]) {
      await invoke(page, "nav/setStudyKind", { studyKind: kind });
      for (const viewport of [{ width: 1440, height: 900 }, { width: 1100, height: 620 }]) {
        await page.setViewportSize(viewport);
        await checkViewport(page, `${kind} ${viewport.width}`);
      }
    }
  });
});
