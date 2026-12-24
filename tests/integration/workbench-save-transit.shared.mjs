// Opt-in fault injection for a study's own disposable loopback services.
// Hold the first successful create-model reply, or only observe a real
// service interruption. The two-window trial can also arm one further
// disconnect on the same project after the held reply has been released.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import net from "node:net";

const local = "127.0.0.1";
const digest = b => createHash("sha256").update(b).digest("hex");
const forbidden = new Set([3000,4000,5001,5002]);

export async function holdStudySave(api, onHeld, { timeoutMs=45000, observeOnly=false } = {}) {
  const origin = new URL(api);
  assert.equal(api, "http://"+local+":"+origin.port);
  assert.ok(Number(origin.port)>1024 && !forbidden.has(Number(origin.port)));
  assert.ok(Number.isSafeInteger(timeoutMs) && timeoutMs>=100 && timeoutMs<=60000);
  const trace=[], opens=[], pending=new Set();
  let held, timer;
  let dropPath, dropped = false;
  let versionGate;
  function release(reason="operator") {
    if (!held || held.released) return false;
    clearTimeout(timer);
    held.released = Date.now();
    held.reason=reason;
    held.deliver();
    return true;
  }
  // The native frontend ends its writing half after exactly one request. A
  // regular Node HTTP server can disconnect before the asynchronous reply.
  // Relay the native wire bytes unmodified, including the original headers.
  const server = net.createServer({allowHalfOpen:true},client=>{
    track(client);
    const parts=[];
    let size=0;
    client.on("data",part=>{
      size+=part.length;
      if (size>4*1024*1024) return client.destroy();
      parts.push(part);
    });
    client.once("end",()=>{
      const bytes=Buffer.concat(parts), cut=bytes.indexOf("\r\n\r\n");
      if (cut<0 || cut>65536) return client.destroy();
      const head=bytes.toString("latin1",0,cut);
      const [method,path]=head.split(" ",2);
      if (!path?.startsWith("/api/") || /^(?:authorization|cookie|transfer-encoding):/im.test(head) ||
        !/^connection: close\r?$/im.test(head) ||
        Number(/^content-length: (\d+)\r?$/im.exec(head)?.[1])!==bytes.length-cut-4) return client.destroy();
      const route=path.split("?")[0];
      const isCreate=method==="POST" && /^\/api\/v1\/projects\/[\w-]+\/models$/.test(route);
      const event={method,path:route,at:Date.now()};
      if (dropped && method==="GET" && (route==="/api/v1/projects" ||
          /^\/api\/v1\/model-versions\/[\w-]+$/.test(route))) opens.push(event);
      if (method!=="GET" || route.includes("/checkpoints/") ||
          (observeOnly && route==="/api/health")) trace.push(event);
      if (isCreate) {
        event.requestSha256=digest(bytes.subarray(cut+4));
        // Correlate a read-only lookup even if there is no HTTP response.
        try {
          const {request_id:id,payload}=JSON.parse(bytes.toString("utf8",cut+4));
          if (payload && typeof payload==="object")
            event.payloadSha256=digest(JSON.stringify(payload));
          if(typeof id==="string" && /^[A-Za-z0-9_-]{16,128}$/.test(id))
            event.requestIdSha256=digest(id);
        } catch { /* A missing identity cannot pass the installed gates. */ }
      }
      const upstream=net.connect(Number(origin.port),local);
      track(upstream);
      upstream.on("error",err=>{
        if (observeOnly) event.transport=err.code;
        client.destroy();
      });
      const chunks=[];
      let count=0;
      upstream.on("data",part=>{
        count+=part.length;
        if (count>(isCreate?2:32)*1024*1024) return upstream.destroy(Error("oversize response"));
        chunks.push(part);
      });
      upstream.once("end",()=>{
        const reply=Buffer.concat(chunks);
        event.status=Number(/^HTTP\/1\.[01] (\d{3}) /.exec(reply.toString("ascii",0,32))?.[1]);
        if (method==="GET" && route.includes("/checkpoints/") && event.status===200) {
          try {
            const status=JSON.parse(reply.subarray(reply.indexOf("\r\n\r\n")+4)).checkpoint.status;
            if (["unknown","deleted","committed"].includes(status)) event.checkpoint=status;
          } catch { /* Only a decoded receipt can count. */ }
        }
        if (method==="GET" && versionGate?.path===route && !versionGate.read && event.status===200) {
          versionGate.read=event;
          event.held=Date.now();
          event.sha256=digest(reply.subarray(reply.indexOf("\r\n\r\n")+4));
          const timeout=setTimeout(()=>versionGate.resume("deadline"),timeoutMs);
          versionGate.resume=reason=>{
            if (event.released) return;
            clearTimeout(timeout);
            event.reason=reason;
            event.released=Date.now();
            event.clientClosed=client.destroyed;
            if (!client.destroyed) {
              client.once("finish",()=>{event.sent=Date.now();});
              client.end(reply);
            }
          };
          versionGate.onHeld(event);
          return;
        }
        if (observeOnly || !isCreate || !(event.status>=200 && event.status<300)) return client.end(reply);
        if (held && route !== dropPath) return client.end(reply);
        event.receiptSha256=digest(reply.subarray(reply.indexOf("\r\n\r\n")+4));
        event.committed=Date.now();
        if (held) {
          dropped = true;
          dropPath = undefined;
          event.disconnected = Date.now();
          client.destroy();
          versionGate?.resume?.("replacement-committed");
          return;
        }
        held={
          deliver(){
            event.released=held.released;
            event.reason=held.reason;
            event.clientClosed=client.destroyed;
            if (client.destroyed) return;
            client.once("finish",()=>{event.sent=Date.now();});
            client.end(reply);
          },
        };
        timer=setTimeout(()=>release("deadline"),timeoutMs);
        onHeld(event);
      });
      upstream.end(bytes);
    });
  });
  function track(socket) {
    pending.add(socket);
    socket.setTimeout(90000,()=>socket.destroy());
    socket.once("error",()=>socket.destroy());
    socket.once("close",()=>pending.delete(socket));
  }
  server.listen(0,local);
  await once(server,"listening");
  const {port}=server.address();
  assert.ok(port>1024 && !forbidden.has(port));
  return {
    url:"http://"+local+":"+port,trace,release,opens,
    holdVersionUntilReplacement(path, onHeld) {
      assert.ok(!observeOnly && held?.released && !dropPath && !dropped && !versionGate);
      assert.match(path,/^\/api\/v1\/model-versions\/[\w-]+$/);
      versionGate={path,onHeld};
    },
    dropNextCreateReply(path) {
      assert.ok(!observeOnly && held?.released && !dropPath && !dropped);
      assert.ok(trace.some(e=>e.path===path && e.method==="POST" && e.released && e.status===201));
      dropPath=path;
    },
    async close() {
      release("shutdown");
      versionGate?.resume?.("shutdown");
      const done=once(server,"close");
      server.close();
      for (const forward of pending) forward.destroy();
      await done;
    },
  };
}
