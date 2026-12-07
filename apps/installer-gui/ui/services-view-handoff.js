// Navigation only. Service inspection and lifecycle commands remain under the user's control.
export function bindServicesViewHandoff(invoke, navigation) {
  let checking = false;
  const available = () => document.visibilityState === "visible" && document.hasFocus() &&
    !window.__kyuubikiInstallerActiveAction;
  async function check() {
    if (checking || !available()) return;
    checking = true;
    try {
      const visit = await invoke("claim_services_view");
      if (typeof visit?.id !== "string" || !Number.isFinite(visit.expires)) return;
      let visible = false;
      try {
        if (available() && Date.now() < visit.expires) {
          navigation.navigate("services");
          visible = navigation.page() === "services" &&
            !!document.querySelector('[data-panel="services"].panel-visible');
        }
      } finally {
        await invoke("finish_services_view", { id: visit.id, visible });
      }
    } finally { checking = false; }
  }
  const poll = () => { void check().catch(error => console.warn("Installer navigation:", String(error))); };
  window.addEventListener("focus", poll);
  // The launcher may publish just after the foreground event, including for an already-open app.
  window.setInterval(poll, 5000);
  poll();
}
