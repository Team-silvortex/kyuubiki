import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  assertLanguageChange,
  chromium,
  createDesktopShellRegressionEnvironment,
} from "./desktop-shell-regression.shared.mjs";
import { captureDesktopGuiArtifacts } from "./desktop-gui-artifacts.mjs";
import { launchIntegrationBrowser } from "./playwright-browser.shared.mjs";
import { assertPeerChoices } from "./peer-choice-geometry.shared.mjs";
import { createWorkbenchRegressionEnvironment } from "./workbench-shell-regression.shared.mjs";

const COMPACT_VIEWPORT = { width: 820, height: 900 };
const MOBILE_VIEWPORT = { width: 430, height: 900 };

async function loadAt(page, url, viewport) {
  await page.setViewportSize(viewport);
  await page.goto(url, { waitUntil: "networkidle", timeout: 60_000 });
}

async function assertTabLine(selected, peer) {
  const style = (button) => button.evaluate((el) => {
    const css = getComputedStyle(el);
    return {
      background: css.backgroundColor,
      inset: css.boxShadow.includes("inset"),
      height: el.getBoundingClientRect().height,
      clipped: el.scrollWidth > el.clientWidth + 1,
    };
  });
  const current = await style(selected);
  const other = await style(peer);
  assert.ok(current.inset && !other.inset, "only the selected tab should have a marker");
  assert.notEqual(current.background, other.background);
  assert.equal(current.height, other.height);
  assert.ok(!current.clipped && !other.clipped);
}

async function assertReportSizing(report) {
  const metrics = await report.evaluate((el) => {
    const original = el.textContent;
    el.textContent = "Ready";
    const short = el.clientHeight;
    el.textContent = "report".repeat(80) + "\nitem".repeat(120);
    el.scrollTop = el.scrollHeight;
    const end = el.scrollTop + el.clientHeight;
    const long = el.clientHeight;
    const wraps = el.scrollWidth <= el.clientWidth + 1;
    const reachedEnd = el.scrollTop > 0 && end >= el.scrollHeight - 1;
    el.textContent = original;
    return { short, long, wraps, reachedEnd };
  });
  assert.ok(metrics.short > 0 && metrics.short < 60);
  assert.ok(metrics.long > metrics.short && metrics.wraps && metrics.reachedEnd);
}

test("Hub, Installer and Workbench use the same selection and control hierarchy", async (t) => {
  const desktop = await createDesktopShellRegressionEnvironment();
  t.after(() => desktop.cleanup());
  const workbench = await createWorkbenchRegressionEnvironment();
  t.after(() => workbench.cleanup());
  const browser = await launchIntegrationBrowser(chromium);
  t.after(() => browser.close());
  const page = await browser.newPage();
  const wide = { width: 1320, height: 860 };
  const brand = JSON.parse(await readFile(new URL("../../assets/brand/brand.json", import.meta.url), "utf8"));
  const label = `${brand.releaseCodename} ${brand.sourceRevision ?? brand.releaseVersion}`;
  const checkIdentity = async (name) => {
    const version = page.locator("#desktop-settings [data-desktop-version]");
    await version.waitFor({ state: "attached" });
    assert.equal(await version.textContent(), label, name);
    assert.equal(await page.title(), `${name} · ${label}`);
  };
  await loadAt(page, desktop.hubUrl, wide);
  await checkIdentity(brand.hubName);
  await assertLanguageChange(page, "zh");
  await checkIdentity(brand.hubName);
  await page.locator("#model-control-open").click();
  const local = page.locator("#assistant-mode-local");
  const model = page.locator("#assistant-mode-llm");
  await assertTabLine(model, local);
  const hint = await page.locator("#assistant-prompt").getAttribute("placeholder");
  assert.match(hint, /\p{Script=Han}/u);
  assert.equal(await page.locator("#assistant-plan-actions").isVisible(), false);
  assert.equal(await page.locator("#assistant-audit-label").isVisible(), false);
  await local.click();
  assert.equal(await page.locator("#assistant-local-prompt").getAttribute("placeholder"), hint);
  await assertTabLine(local, model);
  const close = page.locator("#hub-assistant-close");
  assert.equal(await close.evaluate(el => getComputedStyle(el).backgroundImage), "none");
  await close.click();
  await page.locator("#nav-runtimes").click();
  const card = async (selector) => page.locator(selector).first().evaluate(el => {
    const css = getComputedStyle(el);
    return [css.backgroundColor, css.backgroundImage, css.borderRadius];
  });
  const hubCard = await card("#runtime-status-plane .desktop-runtime-plane__card");
  assert.equal(hubCard[1], "none");
  await loadAt(page, desktop.installerUrl, wide);
  await checkIdentity(brand.installerName);
  await page.locator("[data-tab=services]").click();
  assert.deepEqual(await card("#service-status-plane .desktop-runtime-plane__card"), hubCard);
  await page.locator("#service-status-plane [data-runtime-detail]").first().click();
  assert.deepEqual(await card("#service-status-plane .desktop-runtime-detail"), hubCard);
  await page.locator("[data-tab=integrity]").click();
  const details = page.locator("[data-integrity-tab=details]");
  await details.click();
  assert.equal(await details.getAttribute("aria-pressed"), "true");
  await assertTabLine(details, page.locator("[data-integrity-tab=overview]"));
  await page.locator("[data-tab=updates]").click();
  const tabs = page.locator('[data-panel=updates] [role=tab]');
  await assertTabLine(tabs.nth(0), tabs.nth(1));
  await tabs.first().press("ArrowRight");
  await assertTabLine(tabs.nth(1), tabs.nth(0));
  await tabs.nth(1).press("Home");
  await assertLanguageChange(page, "zh");
  await checkIdentity(brand.installerName);
  for (const viewport of [wide, MOBILE_VIEWPORT]) {
    await page.setViewportSize(viewport);
    const field = await page.locator("#update-channel-select").boundingBox();
    const refresh = await page.locator("[data-action=refresh-update-plan]").boundingBox();
    assert.ok(field && refresh && Math.abs(field.y - refresh.y) < 1);
    assert.ok(Math.abs(field.height - refresh.height) < 1);
    assert.ok(field.height >= (viewport === wide ? 30 : 40));
    assert.ok(await page.locator("#update-state-pill").evaluate(el =>
      el.offsetWidth < el.parentElement.clientWidth * .8));
    assert.ok(await page.locator(".update-summary-grid").evaluate(el =>
      parseFloat(getComputedStyle(el).gap) > 0 && el.scrollWidth <= el.clientWidth + 1));
    await assertReportSizing(page.locator("#update-report-output"));
  }
  await loadAt(page, workbench.workbenchUrl, wide);
  await checkIdentity(brand.applicationName);
  await page.locator(".viewer__back-button").click();
  await assertTabLine(page.locator("[data-shell-page=control]"), page.locator("[data-shell-page=workbench]"));
  await assertReportSizing(page.locator("#status-output"));
  await page.locator("[data-console-tab=logs]").click();
  await assertTabLine(page.locator("[data-console-tab=logs]"), page.locator("[data-console-tab=status]"));
  assert.equal(await page.locator("#log-output").evaluate(el => getComputedStyle(el).backgroundImage), "none");
});

test("Installer remote timeline keeps the selected target, never its former row", async (t) => {
  const desktop = await createDesktopShellRegressionEnvironment();
  t.after(() => desktop.cleanup());
  const browser = await launchIntegrationBrowser(chromium);
  t.after(() => browser.close());
  const page = await browser.newPage();
  await loadAt(page, desktop.installerUrl, { width: 1280, height: 840 });
  await page.evaluate(() => {
    const api = window.__TAURI__.core;
    const invoke = api.invoke.bind(api);
    api.invoke = async (command, ...args) => {
      const result = await invoke(command, ...args);
      if (command !== "remote_node_registry" || !window.timelineNodes) return result;
      const snapshots = [
        { stage: "preflight", status: "succeeded", recorded_at_unix_ms: 1700000000000 },
        { stage: "bootstrap", status: "failed", recorded_at_unix_ms: 1700000100000, summary: "A".repeat(65) },
      ];
      const nodes = window.timelineNodes.map(node => ({
        ...result.nodes[0], workflow_snapshots: snapshots, ...node,
      }));
      return { ...result, nodes };
    };
  });
  await page.locator("[data-tab=remote]").click();
  await page.locator("[data-panel=remote] [data-installer-section-target=fleet]").click();
  const refresh = async (...nodes) => {
    await page.evaluate(items => { window.timelineNodes = items; }, nodes);
    await page.locator("[data-action=refresh-remote-nodes]").click();
    await page.waitForFunction(labels => {
      const titles = document.querySelectorAll(".remote-node-card__title");
      return titles.length === labels.length && labels.every((label, i) => titles[i].textContent === label);
    }, nodes.map(node => node.label));
  };
  const timeline = page.locator("#remote-node-timeline");
  const titles = page.locator(".remote-node-card__title");
  const closed = async () => {
    assert.equal(await timeline.isVisible(), false);
    assert.equal(await timeline.locator("[data-recommended-action]").count(), 0);
    assert.equal(await page.locator(".remote-node-card[data-current]").count(), 0);
  };
  const a = { label: "Node A", agent_id: "agent-a" };
  const b = { label: "Node B", agent_id: "agent-b" };
  await refresh(a, b);
  await closed();
  await titles.first().press("Enter");
  assert.equal(await titles.first().getAttribute("aria-expanded"), "true");
  const older = timeline.locator('[data-timeline-entry-index="1"]');
  await older.press("Space");
  assert.equal(await older.evaluate(el => el === document.activeElement), true);
  await refresh(b, { ...a, label: "Renamed A" });
  assert.equal(await older.getAttribute("aria-pressed"), "true");
  assert.equal(await timeline.locator(".remote-node-timeline__header strong").textContent(), "Renamed A");
  await timeline.locator("[data-latest=true]").press("Enter");
  assert.equal(await timeline.locator("[data-recommended-action]").first().getAttribute("data-recommended-node-index"), "1");
  for (const width of [1280, 760, 370]) {
    await page.setViewportSize({ width, height: 840 });
    const layout = await timeline.evaluate(el => {
      const slots = Array.from(el.querySelectorAll(".remote-node-timeline__summary-slot"));
      const rows = new Set(slots.map(slot => slot.offsetTop));
      const overflow = [el, ...el.querySelectorAll("*")].filter(node => node.clientWidth &&
        node.scrollWidth > node.clientWidth + 2).map(node => node.className);
      const title = el.querySelector("[data-latest=true] strong");
      return { overflow, balanced: slots.length === 4 && rows.size === 2,
        badge: getComputedStyle(title, "::after").position };
    });
    assert.deepEqual(layout, { overflow: [], balanced: true, badge: "static" }, String(width));
  }
  await refresh(b);
  await closed();
  await refresh(a, b);
  await closed();
  await titles.first().click();
  await page.locator("#remote-node-search").fill("Node B");
  await closed();
  await page.locator("#remote-node-search").fill("");
  await closed();
  await titles.first().click();
  await refresh(a, { ...a, label: "Ambiguous" });
  await closed();
  await refresh(a);
  await titles.first().click();
  await refresh({ ...a, label: "Changed target", ssh_port: 2222 });
  await closed();
});

async function assertHubCompactNavigation(page) {
  await page.waitForSelector(".hub-nav--grouped");
  const layout = await page.evaluate(() => {
    const read = (selector) => {
      const element = document.querySelector(selector);
      const bounds = element?.getBoundingClientRect();
      const style = element ? getComputedStyle(element) : null;
      return bounds && style
        ? {
            bottom: bounds.bottom,
            height: bounds.height,
            left: bounds.left,
            overflowX: style.overflowX,
            right: bounds.right,
            top: bounds.top,
          }
        : null;
    };
    const event = document.querySelector(".hub-event-bar");
    return {
      documentWidth: document.documentElement.scrollWidth,
      event: read(".hub-event-bar"),
      eventGridRow: event ? getComputedStyle(event).gridRowStart : null,
      main: read(".hub-main"),
      nav: read(".hub-nav"),
      rail: read(".hub-rail"),
      viewportHeight: window.innerHeight,
      viewportWidth: window.innerWidth,
    };
  });

  assert.ok(layout.rail && layout.nav && layout.main && layout.event);
  assert.ok(layout.rail.height <= 140, "Hub compact rail must not consume the first screen");
  assert.ok(layout.nav.overflowX === "auto" || layout.nav.overflowX === "scroll");
  assert.equal(layout.eventGridRow, "3", "Hub event feedback must own the bottom grid row");
  assert.ok(layout.main.top >= layout.rail.bottom - 1);
  assert.ok(layout.main.bottom <= layout.event.top + 1, "Hub event bar must not cover main content");
  assert.ok(layout.main.height >= layout.viewportHeight * 0.58, "Hub main task surface must dominate compact windows");
  assert.ok(layout.event.height <= 72, "Hub event feedback should remain a compact status bar");
  assert.ok(layout.documentWidth <= layout.viewportWidth);
}

async function assertInstallerCompactNavigation(page) {
  await page.waitForSelector(".sidebar-tab.active");
  const layout = await page.evaluate(() => {
    const read = (selector) => {
      const element = document.querySelector(selector);
      const bounds = element?.getBoundingClientRect();
      const style = element ? getComputedStyle(element) : null;
      return bounds && style
        ? {
            bottom: bounds.bottom,
            flexDirection: style.flexDirection,
            height: bounds.height,
            left: bounds.left,
            overflowX: style.overflowX,
            right: bounds.right,
            top: bounds.top,
            width: bounds.width,
          }
        : null;
    };
    return {
      content: read(".workspace .content"),
      documentWidth: document.documentElement.scrollWidth,
      hero: read(".hero"),
      sidebar: read(".workspace .sidebar"),
      viewportHeight: window.innerHeight,
      viewportWidth: window.innerWidth,
    };
  });

  assert.ok(layout.hero && layout.sidebar && layout.content);
  assert.equal(layout.sidebar.flexDirection, "row");
  assert.ok(layout.sidebar.overflowX === "auto" || layout.sidebar.overflowX === "scroll");
  assert.ok(layout.sidebar.height <= 82, "Installer navigation must stay a compact task rail");
  assert.ok(layout.content.top >= layout.sidebar.bottom - 1);
  assert.ok(layout.content.top <= layout.viewportHeight * 0.46, "Installer work should begin on the first screen");
  assert.ok(Math.abs(layout.content.width - layout.sidebar.width) <= 2);
  assert.ok(layout.documentWidth <= layout.viewportWidth);
}

async function assertInstallerMobileWidth(page) {
  await page.waitForSelector(".sidebar-tab.active");
  const layout = await page.evaluate(() => {
    const bounds = (selector) => {
      const rect = document.querySelector(selector)?.getBoundingClientRect();
      return rect
        ? { bottom: rect.bottom, left: rect.left, right: rect.right, top: rect.top, width: rect.width }
        : null;
    };
    return {
      content: bounds(".workspace .content"),
      documentWidth: document.documentElement.scrollWidth,
      hero: bounds(".hero"),
      sidebar: bounds(".workspace .sidebar"),
      viewportHeight: window.innerHeight,
      viewportWidth: window.innerWidth,
    };
  });

  assert.ok(layout.hero && layout.sidebar && layout.content);
  assert.ok(layout.documentWidth <= layout.viewportWidth, "Installer must not overflow the mobile viewport");
  for (const surface of [layout.hero, layout.sidebar, layout.content]) {
    assert.ok(surface.left >= 0 && surface.right <= layout.viewportWidth + 1);
  }
  assert.ok(layout.content.top <= layout.viewportHeight * 0.62, "Installer work should remain visible on mobile");
}

test("compact desktop windows keep navigation shallow and work visible", async (t) => {
  const environment = await createDesktopShellRegressionEnvironment();
  let browser;

  try {
    browser = await launchIntegrationBrowser(chromium);
    for (const [shell, url, assertion] of [
      ["hub", environment.hubUrl, assertHubCompactNavigation],
      ["installer", environment.installerUrl, assertInstallerCompactNavigation],
    ]) {
      await t.test(shell, async () => {
        const page = await browser.newPage();
        try {
          await loadAt(page, url, COMPACT_VIEWPORT);
          await assertion(page);
        } catch (error) {
          await captureDesktopGuiArtifacts(page, {
            suite: "desktop-gui-compact-navigation",
            scenario: shell,
            viewport: COMPACT_VIEWPORT,
            error,
          });
          throw error;
        } finally {
          await page.close();
        }
      });
    }


    await t.test("Hub project actions stay aligned without clipping localized labels", async () => {
      const page = await browser.newPage();
      try {
        await loadAt(page, environment.hubUrl, MOBILE_VIEWPORT);
        const actions = page.locator(".hub-project-launch .hub-bundle-entry-actions");
        for (const lang of ["en", "zh", "de"]) {
          if (lang !== "en") await assertLanguageChange(page, lang);
          for (const width of [390, 320, 430]) {
            await page.setViewportSize({ width, height: 780 });
            assert.deepEqual(await assertPeerChoices(actions, 3), [3]);
            if (lang === "zh" && width === 390) {
              assert.ok(await actions.locator("button").evaluateAll(buttons => buttons.every(button => {
                const range = document.createRange();
                range.selectNodeContents(button);
                return range.getBoundingClientRect().height < 2 * parseFloat(getComputedStyle(button).fontSize);
              })), "short Chinese labels should fit on one line");
            }
          }
        }
      } finally {
        await page.close();
      }
    });

    await t.test("Hub event text and assistant keep separate hit areas after resize", async () => {
      const page = await browser.newPage();
      try {
        await loadAt(page, environment.hubUrl, COMPACT_VIEWPORT);
        const fab = page.locator("#hub-assistant-fab");
        await page.waitForSelector('html[data-hub-ready="true"]');
        for (const [width, height, dir] of [[1440, 900, "ltr"], [1080, 760, "ltr"], [820, 620, "ltr"], [390, 844, "rtl"]]) {
          await page.setViewportSize({ width, height });
          const layout = await page.evaluate((direction) => {
            document.documentElement.dir = direction;
            const rect = (el) => el.getBoundingClientRect();
            const btn = document.querySelector("#hub-assistant-fab");
            const message = document.querySelector("#hub-event-message");
            message.textContent = "long-runtime-status/".repeat(30);
            const texts = [message, document.querySelector(".hub-event-bar__label")];
            const button = rect(btn);
            const disjoint = texts.every(el => {
              const box = rect(el);
              return box.width > 0 && box.left >= 0 && box.right <= innerWidth + 1
                && (box.right <= button.left + 1 || box.left >= button.right - 1);
            });
            const bar = rect(document.querySelector(".hub-event-bar"));
            return { disjoint, bounded: bar.bottom <= innerHeight + 1 && bar.height <= 72,
              buttonHit: btn.contains(document.elementFromPoint(button.x + button.width / 2, button.y + button.height / 2)) };
          }, dir);
          assert.deepEqual(layout, { disjoint: true, bounded: true, buttonHit: true }, `Hub footer at ${width} ${dir}`);
          await fab.click();
          await page.locator("#hub-assistant-close").click();
          assert.equal(await fab.getAttribute("aria-expanded"), "false");
        }
      } finally {
        await page.close();
      }
    });

    await t.test("installer mobile", async () => {
      const page = await browser.newPage();
      try {
        await loadAt(page, environment.installerUrl, MOBILE_VIEWPORT);
        await assertInstallerMobileWidth(page);
      } catch (error) {
        await captureDesktopGuiArtifacts(page, {
          suite: "desktop-gui-compact-navigation",
          scenario: "installer-mobile",
          viewport: MOBILE_VIEWPORT,
          error,
        });
        throw error;
      } finally {
        await page.close();
      }
    });
  } finally {
    await browser?.close();
    await environment.cleanup();
  }
}, { timeout: 180_000 });
