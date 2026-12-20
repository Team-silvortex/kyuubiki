import test from "node:test";
import {
  assertInstallerRegression,
  chromium,
  createDesktopShellRegressionEnvironment,
} from "./desktop-shell-regression.shared.mjs";
import { assertHubRegression } from "./hub-shell-regression.shared.mjs";
import { assertBundleCreationRegression } from "./hub-bundle-creation.shared.mjs";
import { assertHubHandoffRace } from "./hub-library-handoff-race.shared.mjs";
import { assertHubLibraryLanguageMatrix, assertHubTranslatedRecovery } from "./hub-library-localization.shared.mjs";
import { assertHubRuntimeLocalization } from "./hub-runtime-localization.shared.mjs";
import { assertHubBundleLanguageMatrix, assertInstallerLanguageMatrix } from "./desktop-localization.shared.mjs";
import { assertInstallerServiceLanguageMatrix } from "./installer-service-localization.shared.mjs";
import { captureDesktopGuiArtifacts } from "./desktop-gui-artifacts.mjs";
import { launchIntegrationBrowser } from "./playwright-browser.shared.mjs";

test(
  "Hub and Installer desktop shells render regression-critical panels in a headless preview",
  async (t) => {
    const environment = await createDesktopShellRegressionEnvironment();
    let browser;

    try {
      browser = await launchIntegrationBrowser(chromium);
      await t.test("Hub guides regression gate stays visible and stable", async () => {
        const page = await browser.newPage();
        try {
          for (const viewport of [
            { width: 1440, height: 1100 },
            { width: 1180, height: 920 },
            { width: 1080, height: 760 },
          ]) {
            await page.goto(environment.hubUrl, { waitUntil: "networkidle", timeout: 60_000 });
            try {
              await assertHubRegression(page, viewport);
            } catch (error) {
              await captureDesktopGuiArtifacts(page, {
                suite: "hub-shell-regression",
                scenario: "guides-gate",
                viewport,
                error,
              });
              throw error;
            }
          }
        } finally {
          await page.close();
        }
      });

      await t.test("Hub bundle chooser, validation, cancellation and retry keep the active project safe", async () => {
        const page = await browser.newPage({ viewport: { width: 1180, height: 920 } });
        try {
          await page.goto(environment.hubUrl, { waitUntil: "networkidle", timeout: 60_000 });
          await assertBundleCreationRegression(page);
        } catch (error) {
          await captureDesktopGuiArtifacts(page, { suite: "hub-bundle-creation", scenario: "create-retry", error });
          throw error;
        } finally {
          await page.close();
        }
      });

      await t.test("Hub keeps late editable-project handoffs scoped to their originating selection", async () => {
        const page = await browser.newPage();
        try {
          await assertHubHandoffRace(page, environment.hubUrl);
        } finally {
          await page.close();
        }
      });

      await t.test("Hub keeps translated library search, custom labels and project recovery in sync", async () => {
        const page = await browser.newPage({ viewport: { width: 1180, height: 920 } });
        try {
          await assertHubTranslatedRecovery(page, environment.hubUrl);
          await assertHubLibraryLanguageMatrix(page);
        } catch (error) {
          await captureDesktopGuiArtifacts(page, { suite: "desktop-localization", scenario: "hub-library", error });
          throw error;
        } finally {
          await page.close();
        }
      });

      await t.test("Hub panels keep readings, logs and status separate across 34 languages", async () => {
        const page = await browser.newPage({ viewport: { width: 1080, height: 760 } });
        try {
          await assertHubRuntimeLocalization(page, environment.hubUrl);
        } catch (error) {
          await captureDesktopGuiArtifacts(page, { suite: "desktop-localization", scenario: "hub-runtime", error });
          throw error;
        } finally {
          await page.close();
        }
      });

      await t.test("Hub's 30 packs and Installer's 34 languages preserve project and deployment edits", async () => {
        const page = await browser.newPage({ viewport: { width: 1180, height: 920 } });
        try {
          await page.goto(environment.hubUrl, { waitUntil: "networkidle", timeout: 60_000 });
          await assertHubBundleLanguageMatrix(page);
          await page.goto(environment.installerUrl, { waitUntil: "networkidle", timeout: 60_000 });
          await assertInstallerLanguageMatrix(page);
        } catch (error) {
          await captureDesktopGuiArtifacts(page, { suite: "desktop-localization", scenario: "language-matrix", error });
          throw error;
        } finally {
          await page.close();
        }
      });

      await t.test("Installer service actions and log fallbacks use the selected language without changing native targets", async () => {
        const page = await browser.newPage({ viewport: { width: 1180, height: 920 } });
        try {
          await page.goto(environment.installerUrl, { waitUntil: "networkidle", timeout: 60_000 });
          await assertInstallerServiceLanguageMatrix(page);
        } catch (error) {
          await captureDesktopGuiArtifacts(page, { suite: "desktop-localization", scenario: "service-language-matrix", error });
          throw error;
        } finally {
          await page.close();
        }
      });

      await t.test("Installer startup, integrity, updates, and logs mount cleanly", async () => {
        const page = await browser.newPage();
        try {
          for (const viewport of [
            { width: 1440, height: 1100 },
            { width: 1180, height: 920 },
          ]) {
            await page.goto(environment.installerUrl, { waitUntil: "networkidle", timeout: 60_000 });
            try {
              await assertInstallerRegression(page, viewport);
            } catch (error) {
              await captureDesktopGuiArtifacts(page, {
                suite: "installer-shell-regression",
                scenario: "startup-integrity-updates",
                viewport,
                error,
              });
              throw error;
            }
          }
        } finally {
          await page.close();
        }
      });
    } finally {
      await browser?.close();
      await environment.cleanup();
    }
  },
  { timeout: 240_000 },
);
