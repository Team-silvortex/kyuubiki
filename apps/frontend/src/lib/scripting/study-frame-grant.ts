// A study frame can accept one private port, not commands over the global
// message bus. Remove the listener before handing control to the study, even
// when the grant turns out to be expired or otherwise unusable.
const nativeOrigins = new Set(["tauri://localhost", "http://tauri.localhost", "https://tauri.localhost"]);

export function listenForStudyGrant(host: Window, protocol: string, capabilities: Record<string, true>,
  begin: (port: MessagePort, grant: Record<string, unknown>) => void) {
  const detach = () => host.removeEventListener("message", receive);
  function receive(event: MessageEvent) {
    const { data, origin, ports, source } = event;
    if (source !== host.parent || !nativeOrigins.has(origin) || data?.type !== protocol) return;
    if (data.operation === "probe") {
      host.parent.postMessage({ type: protocol, operation: "ready", ...capabilities,
        ...(data.confirmStudy === true && { confirmStudy: true }) }, origin);
    } else if (data.operation === "begin" && ports.length === 1) {
      detach();
      begin(ports[0], data);
    }
  }
  if (host.parent !== host) host.addEventListener("message", receive);
  return detach;
}
