// Only for two freshly launched loopback Agents in the macOS recovery trial.
// Forward each framed RPC verbatim and drop exactly two genuine replies. No
// invented responses, redirects, implicit retries, credentials or body logs.
import assert from "node:assert/strict";
import { once } from "node:events";
import net from "node:net";

const host = "127.0.0.1";
const submit = "submit_durable_agent_task", cancel = "cancel_durable_agent_execution";
const inspect = "fetch_durable_agent_execution";
const allowed = new Set(["describe_agent", "list_durable_agent_executions", inspect,
  "manage_operator_package", submit, cancel]);

function readFrame(socket, allowProbe=false) {
  return new Promise((resolve, reject) => {
    let bytes = Buffer.alloc(0);
    // Workbench probes the configured loopback port without sending an RPC.
    // An incomplete request or any missing Agent response still fails.
    socket.once("end", () => {
      if (allowProbe && !bytes.length) resolve(null);
    });
    socket.once("close", () => reject(Error("trial frame interrupted")));
    socket.on("data", chunk => {
      bytes = Buffer.concat([bytes, chunk]);
      if (bytes.length < 4) return;
      const length = bytes.readUInt32BE();
      if (!length || length > 8 * 1024 * 1024 || bytes.length > 4 + length) {
        return reject(Error("unexpected trial frame size"));
      }
      if (bytes.length === 4 + length) {
        socket.pause();
        resolve(bytes);
      }
    });
  });
}

export async function interruptDirectReplies(ports) {
  assert.equal(ports.length, 2);
  assert.notEqual(ports[0], ports[1]);
  const targets = ports.map(port => {
    const n = Number(port);
    assert.ok(Number.isSafeInteger(n) && n > 1024 && n < 65536 && ![3000,4000,5001,5002].includes(n));
    return n;
  });
  const sockets = new Set(), trace = [];
  const drops = new Set([submit, cancel]);
  let owner = 0, failure, probes = 0;
  const track = socket => {
    sockets.add(socket);
    socket.setTimeout(12000, () => socket.destroy());
    socket.on("error", () => socket.destroy());
    socket.once("close", () => sockets.delete(socket));
    return socket;
  };
  const server = net.createServer(async client => {
    track(client);
    let agent;
    try {
      const incoming = await readFrame(client, true);
      if (!incoming) {
        probes++;
        return;
      }
      const request = JSON.parse(incoming.toString("utf8", 4));
      const {method, params} = request;
      assert.ok(allowed.has(method));
      assert.equal(request.rpc_version, 1);
      const which = owner;
      if (which === 1) assert.ok(["describe_agent", inspect].includes(method));
      if (method === "manage_operator_package") {
        assert.equal(params.operation?.action, "inspect");
      }
      agent = track(net.connect({host,port:targets[which]}));
      await once(agent, "connect");
      agent.write(incoming);
      const outgoing = await readFrame(agent);
      const reply = JSON.parse(outgoing.toString("utf8", 4));
      assert.equal(reply.id, request.id);
      const dropped = drops.delete(method);
      if (method === submit || method === cancel || method === inspect) {
        const event = {method, which, at: Date.now(), dropped, execution:params.execution_id,
          expectedStore:params.expected_store_id, ok:reply.ok, status:reply.result?.status,
          returnedStore:reply.result?.store_id, error:reply.error?.code,
          ...(which === 1 && {storeMismatch:/store[_ ](?:identity[_ ])?mismatch/i.test(String(reply.error?.message))})};
        trace.push(event);
        if (dropped || which) console.log("Trial transport:", JSON.stringify(event));
      }
      if (dropped) {
        assert.equal(reply.ok, true, "only a successful real receipt counts as lost");
        client.destroy();
      } else {
        client.end(outgoing);
      }
    } catch (err) {
      failure ??= err;
      console.warn("Trial transport stopped:", err.code ?? err.name);
      client.destroy();
    } finally {
      agent?.destroy();
    }
  });
  server.listen(0, host);
  await once(server, "listening");
  const port = server.address().port;
  return {
    port, trace,
    get probes() { return probes; },
    foreign(enable) {
      assert.equal(typeof enable,"boolean");
      assert.equal(drops.size,0);
      if (failure) throw failure;
      owner = Number(enable);
    },
    check() { if (failure) throw failure; },
    async close() {
      for (const socket of sockets) socket.destroy();
      await new Promise(done=>server.close(done));
    },
  };
}
