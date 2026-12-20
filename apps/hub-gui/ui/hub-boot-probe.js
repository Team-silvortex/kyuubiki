(function () {
  function targetLabel(target) {
    if (!target) {
      return "unknown";
    }
    const element = target.closest?.("[data-action], button, select, input, textarea, a") || target;
    const action = element.dataset?.action;
    const id = element.id;
    const text = element.textContent?.trim()?.replace(/\s+/g, " ")?.slice(0, 64);
    return action || id || text || element.tagName || "unknown";
  }

  const severities = new Map([
    ["language:missing", "warning"], ["language:failed", "error"],
    ["runtime:unavailable", "error"], ["runtime:incomplete", "warning"],
    ["action:busy", "warning"], ["boot-probe:fallback", "warning"],
    ["action:missing", "error"], ["action:failed", "error"], ["boot-probe:error", "error"],
    ["boot-probe:app-missing", "error"], ["boot-probe:tauri-missing", "error"], ["boot-probe:rejection", "error"],
  ]);
  function write(message, meta, severity = severities.get(meta) || "normal") {
    const bar = document.getElementById("hub-event-bar");
    if (bar && bar.dataset.severity !== "normal" && /^(stream:|target:|boot-probe:app-handled$)/.test(meta)) return;
    if (bar) bar.dataset.severity = severity;
    const messageNode = document.getElementById("hub-event-message");
    const metaNode = document.getElementById("hub-event-meta");
    if (messageNode) {
      messageNode.textContent = message;
    }
    if (metaNode) {
      metaNode.textContent = meta;
    }
  }

  document.addEventListener("kyuubiki:hub-event", ({ detail }) => write(detail.message, detail.meta));
  function mark(kind, event) {
    if (window.__kyuubikiHubAppReadyAt) return;
    const label = targetLabel(event.target);
    write(`${kind}: ${label}`, `boot-probe:${event.type}`);
  }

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
        const result = await runner();
        write(`fallback complete: ${action}`, typeof result === "string" ? result : "ok", "normal");
      } catch (error) {
        write(`fallback failed: ${action}`, error?.message || String(error), "error");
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
        write(`fallback language failed: ${value}`, error?.message || String(error), "error");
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

  document.addEventListener("pointerdown", (event) => mark("pointer", event), true);
  document.addEventListener(
    "click",
    (event) => {
      mark("click", event);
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
      mark("change", event);
      if (event.target?.id === "shell-language-select") {
        scheduleLanguageFallback(event.target.value);
      }
    },
    true,
  );

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => {
      write("Boot probe mounted.", "boot-probe:ready");
      window.setTimeout(() => {
        if (!window.__kyuubikiHubAppReadyAt) {
          write("Hub app module did not report ready.", "boot-probe:app-missing");
        }
      }, 900);
    });
  } else {
    write("Boot probe mounted.", "boot-probe:ready");
    window.setTimeout(() => {
      if (!window.__kyuubikiHubAppReadyAt) {
        write("Hub app module did not report ready.", "boot-probe:app-missing");
      }
    }, 900);
  }
})();
