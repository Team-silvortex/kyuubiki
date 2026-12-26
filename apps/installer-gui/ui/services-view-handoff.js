// A separate read-only study visit never authorizes a service lifecycle command.
export function bindServicesViewHandoff(invoke, navigation) {
  let pending;
  const available = () => document.visibilityState === "visible" && document.hasFocus() &&
    !window.__kyuubikiInstallerActiveAction;
  async function check(revision) {
    if (!available()) return false;
    const visit = await invoke("claim_services_view");
    if (visit === null) return false;
    if (typeof visit?.id !== "string" || !Number.isFinite(visit.expires)) return;
    let visible = false;
    let control;
    try {
      if (visit.modelStep) control = (await import("./shared/model-handoff.js")).showModelHandoff(visit);
      if (available() && navigation.revision() === revision && Date.now() < visit.expires) {
        if (visit.inspection) {
          if (!control) return;
          const { inspectServices } = await import("./lese-inspection.js");
          const {count,solver,solvers} = await inspectServices(invoke, navigation, visit, control.signal, available, revision);
          const scope=visit.inspection.startsWith("inspect-harness-") ? "Harness" : "E → T → σ";
          control.detail("Lese · " + count + " × " + (solver ?? solvers.length + " ("+scope+")"));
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
  }
  // Launch Services can focus an existing window before Hub publishes its ticket.
  // Only poll again on an empty mailbox, never after a claim or an unknown reply.
  const delays = [120, 360, 900];
  let timer, activation = 0;
  const cancel = () => { activation++; window.clearTimeout(timer); };
  async function poll(epoch, attempt = 0, revision = navigation.revision()) {
    if (epoch !== activation || revision !== navigation.revision()) return;
    try {
      pending ??= check(revision).finally(() => { pending = undefined; });
      if (await pending !== false || epoch !== activation || attempt >= delays.length ||
          document.visibilityState !== "visible" || window.__kyuubikiInstallerActiveAction) return;
      timer = window.setTimeout(() => void poll(epoch, attempt + 1, revision), delays[attempt]);
    } catch { console.warn("Installer navigation: could not verify the handoff"); }
  }
  const wake = () => {
    cancel();
    if (document.visibilityState === "visible") void poll(activation);
  };
  window.addEventListener("focus", wake);
  window.addEventListener("blur", cancel);
  document.addEventListener("visibilitychange", wake);
  window.setInterval(() => void poll(activation, delays.length), 5000);
  wake();
}
