// The child can confirm selection, but cannot issue native commands or nominate another project.
export function installProjectHandoff(frame, invoke, reveal, origin = "http://127.0.0.1:3000") {
  const foreground = () => document.visibilityState !== "hidden" && document.hasFocus();
  function waitForForeground(until) {
    return new Promise(resolve => {
      const done = () => {
        window.removeEventListener("focus", changed);
        document.removeEventListener("visibilitychange", changed);
        clearTimeout(timer);
        resolve();
      };
      const changed = () => { if (foreground()) done(); };
      const timer = setTimeout(done, Math.max(0, until - Date.now()));
      window.addEventListener("focus", changed);
      document.addEventListener("visibilitychange", changed);
      changed();
    });
  }
  const ask = (payload, timeout) => new Promise(resolve => {
    const { port1, port2 } = new MessageChannel();
    const done = value => { clearTimeout(timer); port1.close(); resolve(value); };
    const timer = setTimeout(() => done(null), timeout);
    port1.onmessage = event => done(event.data);
    try {
      frame.contentWindow.postMessage({ type: "kyuubiki:open-existing-project/v1", ...payload }, origin, [port2]);
    } catch { port2.close(); done(null); }
  });
  let busy = false;
  return async () => {
    if (busy || !foreground()) return;
    busy = true;
    try {
      const ticket = await invoke("claim_project_handoff");
      if (!ticket) return;
      let selected = null, reason;
      const latestStart = ticket.expires - 3500;
      while (Date.now() < latestStart) {
        if (!foreground()) { await waitForForeground(latestStart); continue; }
        const probe = await ask({ probe: true }, 600);
        if (probe?.ready === false && probe.reason === "catalog_unavailable") {
          reason = probe.reason;
          break;
        }
        if (probe?.ready === true) {
          if (!foreground() || Date.now() >= latestStart) continue;
          const reply = await ask({ projectId: ticket.projectId, expires: ticket.expires }, 3200);
          if (reply?.selected === ticket.projectId) selected = reply.selected;
          else if (reply?.selected === null && ["catalog_unavailable", "project_not_found"].includes(reply.reason)) reason = reply.reason;
          break; // Never retry a selection whose receipt went missing.
        }
        await new Promise(resolve => setTimeout(resolve, 200));
      }
      await invoke("finish_project_handoff", { id: ticket.id, selected, ...(reason && { reason }) });
      if (selected && foreground()) reveal(selected);
    } finally { busy = false; }
  };
}
