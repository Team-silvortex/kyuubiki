// The child can confirm selection, but cannot issue native commands or nominate another project.
export function installProjectHandoff(frame, invoke, reveal, origin = "http://127.0.0.1:3000", captureNavigation = () => null, showStudy) {
  const foreground = () => document.visibilityState !== "hidden" && document.hasFocus();
  function waitForForeground(until, signal) {
    return new Promise(resolve => {
      const done = () => {
        window.removeEventListener("focus", changed);
        document.removeEventListener("visibilitychange", changed);
        signal?.removeEventListener("abort", done);
        clearTimeout(timer);
        resolve();
      };
      const changed = () => { if (foreground()) done(); };
      const timer = setTimeout(done, Math.max(0, until - Date.now()));
      window.addEventListener("focus", changed);
      document.addEventListener("visibilitychange", changed);
      signal?.addEventListener("abort", done);
      changed();
    });
  }
  const ask = (payload, timeout, signal) => new Promise(resolve => {
    const { port1, port2 } = new MessageChannel();
    const abort = () => done(null);
    const done = value => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      port1.close();
      resolve(value);
    };
    const timer = setTimeout(() => done(null), timeout);
    signal?.addEventListener("abort", abort);
    port1.onmessage = event => done(event.data);
    try {
      frame.contentWindow.postMessage({ type: "kyuubiki:open-existing-project/v1", ...payload }, origin, [port2]);
    } catch { port2.close(); done(null); }
  });
  let busy = false;
  return async (researchOnly = false) => {
    if (busy || !foreground()) return;
    busy = true;
    let control;
    try {
      const signal = captureNavigation();
      const ticket = await invoke("claim_project_handoff", researchOnly ? { researchOnly: true } : undefined);
      if (!ticket) return;
      if (ticket.view === "first-research") {
        // A visit acknowledges the visible preview and a read-only Agent
        // check, never a folder choice or a solve.
        let visible = false;
        let agent = null;
        try {
          if (!signal?.aborted && foreground() && Number.isSafeInteger(ticket.expires) &&
              ticket.expires > Date.now() && !ticket.projectId && !ticket.modelStep) {
            const study = await showStudy?.();
            visible = study?.visible === true && !signal?.aborted && foreground() && ticket.expires > Date.now();
            if (visible && typeof study.agent === "string" && study.agent.trim()) agent = study.agent;
          }
        } finally {
          await invoke("finish_first_research", { id: ticket.id, visible, agent });
        }
        return;
      }
      if (researchOnly) return;
      if (ticket.modelStep) control = (await import("./shared/model-handoff.js")).showModelHandoff(ticket);
      let selected = null, reason;
      const latestStart = ticket.expires - 3500;
      while (!signal?.aborted && !control?.signal.aborted && Date.now() < latestStart) {
        if (!foreground()) { await waitForForeground(latestStart, signal); continue; }
        const probe = await ask({ probe: true }, 600, signal);
        if (signal?.aborted || control?.signal.aborted) break;
        if (probe?.ready === false && probe.reason === "catalog_unavailable") {
          reason = probe.reason;
          break;
        }
        if (probe?.ready === true) {
          if (!foreground() || Date.now() >= latestStart) continue;
          const reply = await ask({ projectId: ticket.projectId, expires: ticket.expires }, 3200, signal);
          if (signal?.aborted) break;
          if (reply?.selected === ticket.projectId) selected = reply.selected;
          else if (reply?.selected === null && ["catalog_unavailable", "project_not_found"].includes(reply.reason)) reason = reply.reason;
          break; // Never retry a selection whose receipt went missing.
        }
        await new Promise(resolve => setTimeout(resolve, 200));
      }
      if (control && selected && !signal?.aborted && foreground()) {
        reveal(selected);
        await control.beforeReceipt();
        if (!control.signal.aborted && !signal?.aborted &&
          (await ask({ verifyProjectId: selected }, 600, signal))?.confirmed !== true) selected = null;
      }
      if (control?.signal.aborted) reason = "model_stopped";
      else if (control && (signal?.aborted || !foreground())) selected = null;
      control?.remove();
      await invoke("finish_project_handoff", { id: ticket.id, selected, ...(reason && { reason }) });
      if (!control && selected && !signal?.aborted && foreground()) reveal(selected);
    } finally { control?.remove(); busy = false; }
  };
}
