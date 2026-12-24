// Test-only MessageChannel peer for unit tests and the WebKit visibility probe.
// No Tauri shell, model credentials or native VM in this fixture.
import { studyRoute } from "../../../../apps/workbench-gui/ui/study-visit.js";

const origin = "http://127.0.0.1:3000";
export function testPeer(frame) {
  let connect, probe, channel, protocol, connected = false;
  const detach = () => {
    clearInterval(probe);
    if (connect) window.removeEventListener("message", connect);
  };
  function open({protocol: type, language, ready, receive, disconnect}) {
    protocol = type;
    channel = new MessageChannel();
    connect = event => {
      if (event.origin !== origin || !event.source || event.source !== frame.contentWindow ||
          event.data?.type !== type || event.data?.operation !== "ready") return;
      detach();
      try { ready(event.data); } catch { disconnect(); }
    };
    channel.port1.onmessage = event => receive(event.data);
    channel.port1.onmessageerror = disconnect;
    window.addEventListener("message", connect);
    probe = setInterval(() => frame.contentWindow?.postMessage({type, operation:"probe"}, origin), 250);
    frame.src = origin + studyRoute(type, language);
  }
  function send(data) {
    if (data.type === "begin") {
      frame.contentWindow.postMessage({ type: protocol, operation: "begin", ...data.grant }, origin, [channel.port2]);
      connected = true;
    } else channel.port1.postMessage(data);
  }
  function settle(data) {
    detach();
    if (connected) send(data);
    else channel?.port2.close();
    channel?.port1.close();
    return connected;
  }
  return { open, send, settle };
}

export function workbenchVisit() {
  const frame = document.createElement("iframe");
  frame.sandbox = "allow-scripts allow-same-origin";
  frame.referrerPolicy = "no-referrer";
  document.body.append(frame);
  return {...testPeer(frame), focus: async () => frame.focus()};
}
