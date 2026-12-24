// Workbench owns routing, its editor and the final commit. This side owns
// the grant, heartbeat and revocation. No alternative execution on transport loss.
export function runStudyVisit({
  frame, signal, protocol, begin, accepts, approved, current = () => true,
  pulseDue, stopWaitMs, drain = false,
}, bind) {
  return new Promise(resolve => {
    const start = Date.now();
    let heartbeat, stopTimer;
    let contact = start, lastPulse = 0, closed = false, connected = false;
    const inactive = () => closed || signal.aborted;
    const stale = now => !approved(now) || now < start || (!connected && now - start > 25_000) ||
      (connected && !(drain && stopTimer) && now - contact > 45_000);

    async function settle(outcome, receipt) {
      if (closed) return;
      closed = true;
      clearInterval(heartbeat);
      clearTimeout(stopTimer);
      signal.removeEventListener("abort", stop);
      try {
        const confirmed = await frame.settle({ type: "settled", phase: outcome.phase, ...receipt });
        if (outcome.phase === "done" && (!confirmed || signal.aborted || !current() || !approved(Date.now())))
          throw Error("study:unconfirmed");
        resolve(outcome);
      } catch {
        resolve({ phase: "failed", reason: "disconnected", jobs: outcome.jobs, feasible: false });
      }
    }

    function fail() {
      if (closed) return;
      if (drain && connected && !stopTimer) {
        try { void frame.send({ type: "stop" }); } catch { /* disconnected */ }
      }
      finish("failed", approved(Date.now()) ? "disconnected" : "expired");
    }

    function stop() {
      if (closed || stopTimer) return;
      if (!connected) return finish("stopped", "stopped");
      stopTimer = setTimeout(fail, stopWaitMs);
      try { void frame.send({ type: "stop" }); } catch { fail(); }
    }

    function choose(fields) {
      if (inactive()) return;
      if (!connected || stale(Date.now()) || !current()) return fail();
      void frame.send({ type: "choice", ...fields });
    }

    const { receive, finish } = bind({ settle, fail, choose, inactive });
    async function message(data) {
      if (closed) return;
      if (!connected || stale(Date.now()) || data?.type === "leaving") return fail();
      if (data?.type === "pong") { contact = Date.now(); return; }
      try { await receive(data); } catch { fail(); }
    }

    function tick() {
      const now = Date.now();
      if (closed) return;
      try {
        if (stale(now)) return fail();
        if (!stopTimer && (signal.aborted || !current())) return stop();
        if (connected && pulseDue(now - lastPulse)) {
          lastPulse = now;
          void frame.send({ type: "pulse" });
        }
      } catch { fail(); }
    }

    if (signal.aborted) return stop();
    if (!approved(start)) return fail();
    try {
      signal.addEventListener("abort", stop, { once: true });
      heartbeat = setInterval(tick, 250);
      frame.open({
        protocol, language: begin.language, disconnect: fail, receive: message,
        ready(data) {
          if (inactive() || connected || !accepts(data) || stale(Date.now()) || !current()) return fail();
          contact = Date.now();
          connected = true;
          void frame.send({ type: "begin", grant: begin });
        },
      });
    } catch { fail(); }
  });
}
