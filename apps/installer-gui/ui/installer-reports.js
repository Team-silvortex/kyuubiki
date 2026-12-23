// Navigation and an explicit refresh may arrive together. Only join reads
// for the same inputs; an older channel must never unlock a new target.
export function onDemandReport({ load, render, reset }) {
  let revision = 0;
  let pending;
  let loaded = false;
  function invalidate() {
    ++revision;
    pending = undefined;
    loaded = false;
    reset("idle");
  }
  function refresh() {
    if (pending) return pending;
    const request = ++revision;
    loaded = false;
    reset("loading");
    pending = Promise.resolve().then(load).then(report => {
      if (request !== revision) return;
      render(report);
      loaded = true;
      return report.rendered;
    }).catch(error => {
      if (request !== revision) return;
      reset("unavailable");
      throw error;
    }).finally(() => {
      if (request === revision) pending = undefined;
    });
    return pending;
  }
  function enter() {
    if (!loaded) void refresh().catch(() => {}); // The panel displays the failure and offers retry.
  }
  return { refresh, enter, invalidate };
}

export function bindReportViews(navigation, integrity, preview, refreshPlan) {
  let deferredIntegrity;
  const updates = document.getElementById("update-panel-root");
  const channel = document.getElementById("update-channel-select");
  const loadVisible = () => {
    const page = navigation.page();
    if (page === "integrity" && deferredIntegrity !== navigation.revision()) integrity.enter();
    if (page === "updates" && updates.dataset.activeInstallerSection === "staging") preview.enter();
  };

  // Observe the resulting view, not just clicks. Navigation shortcuts can
  // change page and subsection together, including keyboard and GUI DSL calls.
  const observer = new MutationObserver(loadVisible);
  observer.observe(document.getElementById("integrity-panel-root"), { attributeFilter: ["class"] });
  observer.observe(updates, { attributeFilter: ["class", "data-active-installer-section"] });
  channel.addEventListener("change", () => {
    preview.invalidate();
    void refreshPlan().catch(() => {});
    loadVisible();
  });
  loadVisible();
  // The observer runs after synchronous navigation. A view-only grant may
  // display the panel but must not perform its usual first native read.
  return openPage => page => {
    openPage(page);
    if (page === "integrity") deferredIntegrity = navigation.revision();
  };
}
