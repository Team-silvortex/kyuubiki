(function () {
  const severities = new Map([
    ["language:missing", "warning"], ["language:failed", "error"],
    ["history:warning", "warning"],
    ["runtime:unavailable", "error"], ["runtime:incomplete", "warning"],
    ["action:busy", "warning"], ["boot-probe:fallback", "warning"],
    ["action:missing", "error"], ["action:failed", "error"], ["boot-probe:error", "error"],
    ["boot-probe:app-missing", "error"], ["boot-probe:tauri-missing", "error"], ["boot-probe:rejection", "error"],
  ]);
  function write(message, meta, severity = severities.get(meta) || "normal") {
    const bar = document.getElementById("hub-event-bar");
    // A late background notification must not replace the result of a user action.
    if (/^(stream:|target:|boot-probe:app-handled$)/.test(meta)) return;
    if (bar) {
      const previous = bar.dataset.eventCode;
      const ready = meta === "app:ready" || meta === "startup:ready";
      const recovered = ready && previous === "boot-probe:app-missing";
      const background = ready || meta === "language:sync" || meta === "boot-probe:app-missing";
      if (background && !recovered && (bar.dataset.severity !== "normal" || previous?.startsWith("action:"))) return;
      bar.dataset.eventCode = meta;
      bar.dataset.severity = severity;
    }
    const messageNode = document.getElementById("hub-event-message");
    if (messageNode) {
      messageNode.textContent = message;
      messageNode.title = message;
    }
  }

  document.addEventListener("kyuubiki:hub-event", ({ detail }) => write(detail.message, detail.meta));
  function invoke(command, payload) {
    const tauriInvoke = window.__TAURI__?.core?.invoke;
    if (!tauriInvoke) {
      write("Tauri invoke unavailable.", "boot-probe:tauri-missing");
      return Promise.reject(new Error("Tauri invoke unavailable"));
    }
    return tauriInvoke(command, payload || {});
  }

  function fallbackForAction(action) {
    async function runBundleRead(command) {
      const path = document.getElementById("project-bundle-path")?.value || "";
      const result = await invoke(command, { payload: { path } });
      const output = document.getElementById("project-bundle-output");
      if (output) {
        output.textContent = String(result);
      }
      return result;
    }

    switch (action) {
      case "open-workbench":
        return () => invoke("launch_workbench_gui");
      case "open-installer":
        return () => invoke("launch_installer_gui");
      case "validate-env":
        return () => invoke("guarded_mutation_action", { payload: { action: "validate_env" } });
      case "start-local":
        return () => invoke("guarded_mutation_action", { payload: { action: "service_start", mode: "local" } });
      case "desktop-status":
        return () => invoke("desktop_status");
      case "run-doctor":
        return () => invoke("doctor_report");
      case "project-inspect":
        return () => runBundleRead("project_bundle_inspect");
      case "project-validate":
        return () => runBundleRead("project_bundle_validate");
      case "open-docs-index":
        return () => invoke("open_docs_index");
      case "open-current-line-doc":
        return () => invoke("open_current_line_doc");
      case "open-operations-doc":
        return () => invoke("open_operations_doc");
      case "open-troubleshooting-doc":
        return () => invoke("open_troubleshooting_doc");
      default:
        return null;
    }
  }

  function wasHandledByApp(action) {
    const claimedAt = Number(window.__kyuubikiHubDomClickAt || 0);
    const startedAt = Number(window.__kyuubikiHubActionStartedAt || 0);
    const completedAt = Number(window.__kyuubikiHubActionCompletedAt || 0);
    const claimedAction = window.__kyuubikiHubClaimedAction;
    const lastAction = window.__kyuubikiHubLastAction;
    const lastCompletedAction = window.__kyuubikiHubLastCompletedAction;
    const actionClaimed =
      claimedAction === action && Number.isFinite(claimedAt) && Date.now() - claimedAt < 1200;
    const actionStarted =
      lastAction === action && Number.isFinite(startedAt) && Date.now() - startedAt < 1200;
    const actionCompleted =
      lastCompletedAction === action && Number.isFinite(completedAt) && Date.now() - completedAt < 1200;
    return actionClaimed || actionStarted || actionCompleted;
  }

  function scheduleFallback(action) {
    const runner = fallbackForAction(action);
    if (!runner) {
      return;
    }

    window.setTimeout(async () => {
      if (wasHandledByApp(action)) {
        return;
      }

      try {
        write(`fallback running: ${action}`, "boot-probe:fallback");
        await runner();
        write(`fallback complete: ${action}`, "boot-probe:complete");
      } catch (error) {
        write(`fallback failed: ${action} · ${error?.message || String(error)}`, "boot-probe:failed", "error");
      }
    }, 250);
  }

  function scheduleLanguageFallback(value) {
    window.setTimeout(async () => {
      if (window.__kyuubikiHubLanguageChangeAt && Date.now() - window.__kyuubikiHubLanguageChangeAt < 1200) {
        return;
      }

      try {
        write(`fallback language save: ${value}`, "boot-probe:fallback");
        const payload = await invoke("set_global_language_preference", {
          payload: { language: value || "en" },
        });
        write(`fallback language saved: ${payload?.language || value || "en"}`, "language:fallback");
      } catch (error) {
        write(`fallback language failed: ${value} · ${error?.message || String(error)}`, "language:failed");
      }
    }, 250);
  }

  window.addEventListener("error", (event) => {
    write(`js error: ${event.message || "unknown error"}`, "boot-probe:error");
  });

  window.addEventListener("unhandledrejection", (event) => {
    const reason = event.reason?.message || String(event.reason || "unknown rejection");
    write(`promise rejection: ${reason}`, "boot-probe:rejection");
  });

  document.addEventListener(
    "click",
    (event) => {
      const action = event.target?.closest?.("[data-action]")?.dataset?.action;
      if (action) {
        scheduleFallback(action);
      }
    },
    true,
  );
  document.addEventListener(
    "change",
    (event) => {
      if (event.target?.id === "shell-language-select") {
        scheduleLanguageFallback(event.target.value);
      }
    },
    true,
  );

  function checkStartup() {
    window.setTimeout(() => {
      if (!window.__kyuubikiHubAppReadyAt) {
        write("Hub is taking longer than usual to start.", "boot-probe:app-missing");
      }
    }, 900);
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", checkStartup, { once: true });
  } else {
    checkStartup();
  }
})();
