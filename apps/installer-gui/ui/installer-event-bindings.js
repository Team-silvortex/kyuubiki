function publishInstallerActionState(action, status, error) {
  const now = Date.now();
  window.__kyuubikiInstallerLastAction = action;
  window.__kyuubikiInstallerActionStatus = status;
  if (status === "running") {
    window.__kyuubikiInstallerActionStartedAt = now;
  } else {
    window.__kyuubikiInstallerActionSettledAt = now;
  }
  if (status === "completed") {
    window.__kyuubikiInstallerActionCompletedAt = now;
    window.__kyuubikiInstallerLastCompletedAction = action;
  }
  document.dispatchEvent(new CustomEvent("kyuubiki:installer-action", {
    detail: {
      action,
      status,
      activeAction: window.__kyuubikiInstallerActiveAction ?? null,
      error: error ? String(error?.message || error) : null,
    },
  }));
}

export function bindInstallerActionHandlers(actionHandlers) {
  let activeAction = null;
  async function dispatch(action, button) {
    const handler = Object.hasOwn(actionHandlers, action) ? actionHandlers[action] : null;
    if (typeof handler !== "function") {
      publishInstallerActionState(action, "missing");
      throw new Error("Unknown Installer action");
    }
    if (activeAction !== null) {
      publishInstallerActionState(action, "blocked", `Installer action already running: ${activeAction}`);
      throw new Error("Installer busy");
    }
    // Own the request before notifying automation, which may dispatch another click.
    activeAction = action;
    window.__kyuubikiInstallerActiveAction = action;
    const previousBusy = button?.getAttribute("aria-busy");
    let status = "completed";
    let failure;
    try {
      button?.setAttribute("aria-busy", "true");
      publishInstallerActionState(action, "running");
      await handler();
    } catch (error) {
      status = "failed";
      failure = error;
    } finally {
      activeAction = null;
      window.__kyuubikiInstallerActiveAction = null;
      if (previousBusy == null) button?.removeAttribute("aria-busy");
      else button?.setAttribute("aria-busy", previousBusy);
    }
    // Completion listeners can start the next action without the old owner blocking it.
    publishInstallerActionState(action, status, failure);
    if (status === "failed") throw failure;
  }
  document.addEventListener("click", async (event) => {
    const button = event.target?.closest?.("[data-action]");
    if (button && !button.disabled) await dispatch(button.dataset.action, button).catch(() => {});
  });
  return dispatch;
}

export function bindInstallerSidebarTabs() {
  const tabs = [...document.querySelectorAll(".sidebar-tab")];
  const panels = [...document.querySelectorAll(".panel[data-panel]")];
  let revision = 0;
  function navigate(page) {
    const tab = tabs.find(item => item.dataset.tab === page);
    const panel = panels.find(item => item.dataset.panel === page);
    if (!tab || !panel || tab.disabled) throw new Error("Installer page unavailable");
    revision++;
    tabs.forEach(item => {
      item.classList.toggle("active", item === tab);
      if (item === tab) item.setAttribute("aria-current", "page");
      else item.removeAttribute("aria-current");
    });
    panels.forEach(item => item.classList.toggle("panel-visible", item === panel));
  }
  tabs.forEach(tab => tab.addEventListener("click", () => navigate(tab.dataset.tab)));
  return { pages: tabs.map(tab => tab.dataset.tab), navigate, revision: () => revision,
    page: () => tabs.find(item => item.classList.contains("active"))?.dataset.tab };
}

export function bindInstallerSensitiveFields(ids, fieldIds) {
  fieldIds.forEach((id) => {
    ids(id)?.addEventListener("input", () => {
      ids(id).dataset.configured = "false";
    });
  });
}
