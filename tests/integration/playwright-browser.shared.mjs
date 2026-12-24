import assert from "node:assert/strict";

// One-shot handoff for browser fixtures, including the Node 20 CI runners.
export function pendingStep() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  // A held reply is released by the test. Waiting for an event to arrive,
  // however, must fail locally instead of exhausting the entire parent suite.
  async function wait(label, timeoutMs = 16_000) {
    let timer;
    try {
      return await Promise.race([promise, new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Timed out waiting for ${label}`)), timeoutMs);
      })]);
    } finally {
      clearTimeout(timer);
    }
  }
  return { promise, resolve, wait };
}

function isMissingBundledBrowser(error) {
  const message = String(error?.message || error || "");
  return message.includes("Executable doesn't exist") || message.includes("playwright install");
}

export async function launchIntegrationBrowser(chromium, options = {}) {
  const executablePath = process.env.KYUUBIKI_PLAYWRIGHT_EXECUTABLE_PATH?.trim();
  if (executablePath) {
    return chromium.launch({ headless: true, ...options, executablePath });
  }

  try {
    return await chromium.launch({ headless: true, ...options });
  } catch (error) {
    if (isMissingBundledBrowser(error)) {
      const channel = process.env.KYUUBIKI_PLAYWRIGHT_CHANNEL?.trim() || "chrome";
      return chromium.launch({ headless: true, ...options, channel });
    }
    const message = String(error?.message || error || "");
    // A Linux libdbus startup crash precedes every test/page. Never retry test failures.
    if (!message.includes("browserType.launch:") ||
        !message.includes("libdbus") ||
        !(message.includes("SIGSEGV") || message.includes("Received signal 11"))) throw error;
    console.warn("Chromium crashed in libdbus before opening a page; retrying launch once.");
    try {
      return await chromium.launch({ headless: true, ...options });
    } catch (retryError) {
      throw new AggregateError([error, retryError], "Chromium startup failed twice", { cause: retryError });
    }
  }
}

export async function clickIntegrationControl(page, selector, label) {
  const candidates = page.locator(selector);
  const target = candidates.first();
  await waitForVisibleOrPageError(page, target, label);
  assert.equal(await candidates.count(), 1, `${label} should resolve to one visible control`);
  await target.click({ timeout: 15_000 });
  return target;
}

export async function waitForVisibleOrPageError(page, locator, label, timeout = 30_000) {
  let rejectPageError;
  const pageError = new Promise((_, reject) => {
    rejectPageError = (error) => reject(new Error(`${label} aborted after client error: ${error.message}`));
    page.once("pageerror", rejectPageError);
  });
  try {
    await Promise.race([
      locator.waitFor({ state: "visible", timeout }),
      pageError,
    ]);
  } finally {
    page.off("pageerror", rejectPageError);
  }
}

// Chromium rejects Browser.setWindowBounds while a native fullscreen element is active.
// Keep the emulation session alive until its page/context closes: detaching it resets metrics.
const fullscreenViewportSessions = new WeakMap();

export async function resizeFullscreenViewport(page, { width, height }) {
  assert.ok(Number.isInteger(width) && width > 0, "fullscreen viewport width must be positive");
  assert.ok(Number.isInteger(height) && height > 0, "fullscreen viewport height must be positive");
  assert.equal(await page.evaluate(() => !!document.fullscreenElement), true,
    "fullscreen resize must exercise native fullscreen, not the window-local fallback");
  let session = fullscreenViewportSessions.get(page);
  if (!session) {
    session = await page.context().newCDPSession(page);
    fullscreenViewportSessions.set(page, session);
  }
  // Emulate the content viewport without asking Chromium to resize its fullscreen OS window.
  // page.viewportSize() remains Playwright's original bookkeeping; use DOM metrics in this mode.
  await session.send("Emulation.setDeviceMetricsOverride", {
    width, height, screenWidth: width, screenHeight: height,
    deviceScaleFactor: await page.evaluate(() => window.devicePixelRatio),
    mobile: false,
  });
  await page.waitForFunction(([w, h]) => !!document.fullscreenElement &&
    window.innerWidth === w && window.innerHeight === h, [width, height]);
}
