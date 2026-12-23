// A separate read-only study visit never authorizes a service lifecycle command.
export function bindServicesViewHandoff(invoke, navigation) {
  let checking = false;
  const available = () => document.visibilityState === "visible" && document.hasFocus() &&
    !window.__kyuubikiInstallerActiveAction;
  async function check() {
    if (checking || !available()) return;
    checking = true;
    const revision = navigation.revision();
    try {
      const visit = await invoke("claim_services_view");
      if (typeof visit?.id !== "string" || !Number.isFinite(visit.expires)) return;
      let visible = false;
      let control;
      try {
        if (visit.modelStep) control = (await import("./shared/model-handoff.js")).showModelHandoff(visit);
        if (available() && Date.now() < visit.expires) {
          if (visit.inspection) {
            if (!control) return;
            const { inspectServices } = await import("./lese-inspection.js");
            const {count,solver,solvers} = await inspectServices(invoke, navigation, visit, control.signal, available, revision);
            control.detail("Lese · " + count + " × " + (solver ?? solvers.length + " (E → T → σ)"));
          } else navigation.navigate("services");
          if (control) await control.beforeReceipt();
          visible = (!visit.inspection || (available() && navigation.revision() === revision + 1 &&
            !control.signal.aborted && Date.now() < visit.expires)) && navigation.page() === "services" &&
            !!document.querySelector('[data-panel="services"].panel-visible');
        }
      } finally {
        control?.remove();
        await invoke("finish_services_view", { id: visit.id, visible, ...(control?.signal.aborted && { stopPlan: true }) });
      }
    } finally { checking = false; }
  }
  const poll = () => { void check().catch(error => console.warn("Installer navigation:", String(error))); };
  window.addEventListener("focus", poll);
  // The launcher may publish just after the foreground event, including for an already-open app.
  window.setInterval(poll, 5000);
  poll();
}
