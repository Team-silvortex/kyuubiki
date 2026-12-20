function afterFirstPaint(task) {
  const schedule = window.requestAnimationFrame && !document.hidden
    ? (callback) => window.requestAnimationFrame(() => window.requestAnimationFrame(callback))
    : (callback) => window.setTimeout(callback, 0);

  return new Promise((resolve) => {
    schedule(() => resolve(task()));
  });
}

function duringIdle(task) {
  return new Promise((resolve) => {
    const run = () => resolve(task());
    if (window.requestIdleCallback) {
      window.requestIdleCallback(run, { timeout: 1200 });
      return;
    }
    window.setTimeout(run, 48);
  });
}

async function settleInstallerStartup(label, task) {
  try {
    await task();
  } catch (error) {
    console.warn(`Installer startup phase failed: ${label}`, error);
  }
}

// Startup runs independently of manual refreshes. A delayed initial reply must
// not replace a newer read or edits made while individual controls were usable.
export function panelReader(read, render, { fields, clearOnError, describe } = {}) {
  let revision = 0;
  const edited = new Set();
  for (const field of fields || []) {
    field.addEventListener("input", () => edited.add(field));
    field.addEventListener("change", () => edited.add(field));
  }
  return async ({ initial = false } = {}) => {
    if (initial && revision) return;
    if (!initial) edited.clear();
    const request = ++revision;
    try {
      const report = await read();
      if (request !== revision) return;
      const drafts = Array.from(edited, field => ({
        field, value: field.value, start: field.selectionStart, end: field.selectionEnd,
      }));
      render(report);
      for (const { field, value, start, end } of drafts) {
        if (field.value === value) continue;
        field.value = value;
        if (start != null) field.setSelectionRange(start, end);
      }
      return describe ? describe(report) : report?.rendered;
    } catch (error) {
      if (request !== revision) return;
      if (clearOnError) render(null);
      throw error;
    }
  };
}

export function runInstallerStartup({
  invoke,
  runAction,
  loadLanguage,
  loadDesktopBrand,
  applyBrandConfig,
  syncDesktopStates,
  reportPackagedBootReady,
  refreshDoctor,
  refreshServiceStatus,
  refreshInventory,
  refreshUpdateSourceConfig,
  refreshLatestDownloadedUpdate,
  refreshLatestAppliedUpdate,
  refreshLatestStagedUpdate,
  refreshInstallerProvenance,
  loadInitialEnvironment,
  refreshRemotePolicy,
  refreshCertificateAuthority,
  refreshRemoteNodes,
  refreshRuntimeLog,
  renderRuntimeLog,
  renderRegressionGateReport,
  liveTailToggle,
  startRuntimeLogStream,
  showCompletion,
  brandConfigName,
}) {
  syncDesktopStates();
  void settleInstallerStartup("language", loadLanguage);
  void settleInstallerStartup("brand", async () => {
    const brand = await loadDesktopBrand();
    if (brand) applyBrandConfig(brand);
  });
  const environment = invoke("read_env_file").catch(() => null).then(loadInitialEnvironment);
  void settleInstallerStartup("doctor", () => runAction("doctor", refreshDoctor, { skipOutput: true }));
  void settleInstallerStartup("services", refreshServiceStatus);

  const painted = afterFirstPaint(() => {
    void settleInstallerStartup("inventory", refreshInventory);

    // No full workspace scans at boot. A slow log, history file or remote
    // registry must not delay the gate warning or any other independent read.
    const background = {
      "regression-gate": async () => {
        const report = await invoke("regression_gate_report").catch(() => null);
        renderRegressionGateReport(report);
        const gate = report?.overall_gate_status;
        if (gate && gate !== "pass") {
          showCompletion(`${brandConfigName()} ready. Unified regression gate is ${gate}; review benchmark or workflow drift before packaging or rollout.`,
            gate === "fail" ? "error" : "warning");
        }
      },
      "update-source": refreshUpdateSourceConfig,
      "downloaded-update": refreshLatestDownloadedUpdate,
      "applied-update": refreshLatestAppliedUpdate,
      "staged-update": refreshLatestStagedUpdate,
      provenance: refreshInstallerProvenance,
      "remote-policy": refreshRemotePolicy,
      "certificate-authority": refreshCertificateAuthority,
      "remote-nodes": refreshRemoteNodes,
      "runtime-log": async () => {
        await refreshRuntimeLog().catch(() => renderRuntimeLog("runtime log unavailable"));
        if (liveTailToggle.checked) await startRuntimeLogStream();
      },
    };
    for (const [label, read] of Object.entries(background)) {
      void duringIdle(() => settleInstallerStartup(label, () => read({ initial: true })));
    }
  });

  // The shell is usable once the wizard has a saved or editable profile and
  // the first frame has had a chance to paint. Diagnostics are not a prerequisite.
  return settleInstallerStartup("ready", async () => {
    await Promise.all([environment, painted]);
    await reportPackagedBootReady();
  });
}
