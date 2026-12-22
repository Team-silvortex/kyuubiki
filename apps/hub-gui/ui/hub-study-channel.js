// A study owns one loopback frame and one transferred port. Only the
// handshake uses window messages; decisions and settlement never do.
const origin = "http://127.0.0.1:3000";

export function runStudyFrame({
  frame, signal, protocol, path, begin, accepts, approved, current = () => true,
  pulseDue, stopWaitMs, drain = false,
}, bind) {
  return new Promise(resolve => {
    const start = Date.now();
    let channel, port, heartbeat, stopTimer;
    let contact = start, lastPulse = 0, closed = false;
    const inactive = () => closed || signal.aborted;
    const stale = now => !approved(now) || now < start || (!port && now - start > 25_000) ||
      (port && !(drain && stopTimer) && now - contact > 45_000);

    function settle(outcome, receipt) {
      if (closed) return;
      closed = true;
      clearInterval(heartbeat);
      clearTimeout(stopTimer);
      signal.removeEventListener("abort", stop);
      window.removeEventListener("message", connect);
      try {
        port?.postMessage({ type: "settled", phase: outcome.phase, ...receipt });
        resolve(outcome);
      } catch {
        // No winner or export if the final acknowledgement could not be sent.
        resolve({ phase: "failed", reason: "disconnected", jobs: outcome.jobs, feasible: false });
      } finally {
        channel?.port1.close();
        if (!port) channel?.port2.close();
      }
    }

    function fail() {
      if (closed) return;
      if (drain && port && !stopTimer) {
        try { port.postMessage({ type: "stop" }); } catch { /* disconnected */ }
      }
      finish("failed", approved(Date.now()) ? "disconnected" : "expired");
    }

    function stop() {
      if (closed || stopTimer) return;
      if (!port) return finish("stopped", "stopped");
      stopTimer = setTimeout(fail, stopWaitMs);
      try { port.postMessage({ type: "stop" }); } catch { fail(); }
    }

    function choose(fields) {
      if (inactive()) return;
      if (!port || stale(Date.now()) || !current()) return fail();
      port.postMessage({ type: "choice", ...fields });
    }

    const { receive, finish } = bind({ settle, fail, choose, inactive });
    async function message({ data }) {
      if (closed) return;
      if (stale(Date.now()) || data?.type === "leaving") return fail();
      if (data?.type === "pong") { contact = Date.now(); return; }
      try { await receive(data); } catch { fail(); }
    }

    function connect(event) {
      if (inactive() || port || event.origin !== origin || !event.source || event.source !== frame.contentWindow ||
          event.data?.type !== protocol || event.data?.operation !== "ready") return;
      window.removeEventListener("message", connect);
      try {
        if (!accepts(event.data) || stale(Date.now()) || !current()) return fail();
        event.source.postMessage({ type: protocol, operation: "begin", ...begin }, origin, [channel.port2]);
        port = channel.port1;
        contact = Date.now();
        port.onmessage = message;
        port.onmessageerror = fail;
      } catch { fail(); }
    }

    function tick() {
      const now = Date.now();
      if (closed) return;
      try {
        if (stale(now)) return fail();
        if (!stopTimer && (signal.aborted || !current())) return stop();
        if (!port) frame.contentWindow?.postMessage({ type: protocol, operation: "probe" }, origin);
        else if (pulseDue(now - lastPulse)) {
          lastPulse = now;
          port.postMessage({ type: "pulse" });
        }
      } catch { fail(); }
    }

    if (signal.aborted) return stop();
    if (!approved(start)) return fail();
    try {
      channel = new MessageChannel();
      signal.addEventListener("abort", stop, { once: true });
      window.addEventListener("message", connect);
      heartbeat = setInterval(tick, 250);
      frame.src = origin + path;
    } catch { fail(); }
  });
}
