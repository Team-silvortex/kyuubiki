// Read actual GUI state at incoming selections and outgoing replies. Never supply a reply.
(() => {
  const doc = crypto.randomUUID();
  const calls = new WeakMap();
  const active = () => window.__kyuubikiGui?.state().selectedProjectId || "none";
  window.addEventListener("message", event => {
    if (event.source === parent && event.data?.type === "kyuubiki:open-existing-project/v1" &&
        event.data.projectId && event.ports[0]) {
      calls.set(event.ports[0], { doc, before: active(), target: event.data.projectId });
    }
  }, true);
  const send = MessagePort.prototype.postMessage;
  MessagePort.prototype.postMessage = function (data, ...rest) {
    const call = calls.get(this);
    if (call && data?.selected) {
      void fetch("/qa/readback?" + new URLSearchParams({ ...call, after: active() }));
    }
    return send.call(this, data, ...rest);
  };
})();
