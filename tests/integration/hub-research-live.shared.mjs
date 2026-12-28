// Opt-in GUI qualification only. No installed service, database or external provider.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { access, mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { ROOT } from "./desktop-shell-regression.shared.mjs";
import { holdStudySave } from "./workbench-save-transit.shared.mjs";

const host = "127.0.0.1";
const binary = name => path.join(ROOT, "workers/rust/target/release", name + (process.platform === "win32" ? ".exe" : ""));

async function newPort() {
  const probe = net.createServer();
  probe.listen(0, host);
  await once(probe, "listening");
  const { port } = probe.address();
  await new Promise(resolve => probe.close(resolve));
  assert.ok(port > 1024 && ![3000, 4000, 5001, 5002].includes(port));
  return port;
}

async function confirmsAgent(port, id, pinned, requiredSolver, observe = false, cluster = id) {
  const socket = net.connect(Number(port), host);
  try {
    socket.setTimeout(1500, () => socket.destroy());
    await once(socket, "connect");
    const body = Buffer.from(JSON.stringify({ rpc_version: 1, id: "research", method: "describe_agent", params: {} }));
    const size = Buffer.alloc(4);
    size.writeUInt32BE(body.length);
    socket.write(Buffer.concat([size, body]));
    let data = Buffer.alloc(0);
    for await (const chunk of socket) {
      data = Buffer.concat([data, chunk]);
      if (data.length >= 4 && data.length >= 4 + data.readUInt32BE()) {
        const { ok, result } = JSON.parse(data.subarray(4, 4 + data.readUInt32BE()).toString());
        assert.ok(ok && result.solver_control);
        assert.equal(result.runtime.cluster_id, cluster);
        const { os, arch, executable_sha256 } = result.solver_build ?? {};
        if (pinned || requiredSolver) {
          assert.equal(result.deployment_readiness.agent_id, id);
          assert.equal(result.deployment_readiness.ready, true);
          const method = requiredSolver ?? "solve_truss_2d";
          for (const name of Array.isArray(method) ? method : [method]) {
            assert.ok(result.protocol.methods.includes(name), id + " lacks " + name);
          }
          assert.match(executable_sha256, /^[0-9a-f]{64}$/);
        }
        if (pinned) {
          assert.equal(os, "linux");
          assert.equal(executable_sha256, pinned);
        }
        if (observe) {
          const instance = result.lifecycle?.process_instance_id;
          const starts = result.watchdog?.total_started_execution_count;
          assert.ok(typeof instance === "string" && instance.length && instance !== "unavailable");
          assert.ok(Number.isSafeInteger(starts) && starts >= 0);
          return { id, os, arch, executable_sha256, verifiedSolver:requiredSolver, instance, starts };
        }
        return { id, os, arch, executable_sha256, ...(requiredSolver && { verifiedSolver:requiredSolver }) };
      }
    }
  } catch (error) {
    if (error.code !== "ECONNREFUSED") throw error;
  } finally { socket.destroy(); }
  return false;
}

export async function withStudyServices(use, { library, prepareAssets, peer, requiredSolver, onSaveHeld, changedInstallerPool, transactionCut, managedOperator, directStudy } = {}) {
  if (directStudy) assert.ok(!peer && !managedOperator, "direct study trials require owned local Agents");
  if (transactionCut) assert.ok(!library && !peer && !onSaveHeld && !changedInstallerPool);
  if (managedOperator) assert.ok(process.platform==="darwin" && !library &&
    !onSaveHeld && !changedInstallerPool && !transactionCut);
  if (managedOperator && peer) assert.equal(requiredSolver,"run_operator_task_ir");
  // Only the opt-in beam restart trial can retain an isolated SQLite library.
  // Service homes, ports, worker journals and browser state are always fresh.
  if (library) {
    const relative = path.relative(ROOT, library).split(path.sep).join("/");
    assert.match(relative, /^outputs\/lese-beam-loop\.[a-zA-Z0-9]+\/session-[a-zA-Z0-9]{6}\/study-db$/);
    assert.equal(await realpath(library), path.resolve(await realpath(ROOT), relative));
  }
  return serveStudy(use, { library, prepareAssets, peer, requiredSolver, onSaveHeld, changedInstallerPool, transactionCut, managedOperator, directStudy });
}

// Retain only this run's private test database across two disjoint service lifetimes.
export async function withStudyRestart(before, after, { peer, prepareAssets, requiredSolver } = {}) {
  const library = await mkdtemp(path.join(os.tmpdir(), "kyuubiki-study-library-"));
  try {
    const receipt = await serveStudy(before, { library, peer, prepareAssets, requiredSolver });
    return await serveStudy(suite => after(suite, receipt), { library, peer, prepareAssets, requiredSolver });
  } finally {
    await rm(library, { recursive: true, force: true });
  }
}

async function serveStudy(use, { library, prepareAssets, peer, requiredSolver, onSaveHeld, changedInstallerPool, transactionCut, managedOperator, directStudy }) {
  const assets = path.join(ROOT, "apps/frontend/out");
  await access(path.join(assets, "research/beam.html"));
  await access(binary("kyuubiki-cli"));
  await access(binary("kyuubiki-runtime"));
  const root = await mkdtemp(path.join(os.tmpdir(), "kyuubiki-study-"));
  const state = library ?? root;
  const owned = [];
  let transit, directTrial;
  const delayed=managedOperator==="owner-interruption";
  if (delayed) assert.ok(!peer && requiredSolver==="run_operator_task_ir");
  async function launch(cmd, args, cwd, env, ready) {
    const child = spawn(cmd, args, { cwd, stdio: ["ignore", "pipe", "pipe"], env: {
      PATH: process.env.PATH, LANG: "en_US.UTF-8", HOME: root, TMPDIR: root, ...env,
    } });
    owned.push(child);
    let tail = "", err;
    child.on("error", e => { err = e; });
    for (const stream of [child.stdout, child.stderr]) stream.on("data", b => { tail = (tail + b).slice(-3000); });
    for (let i = 0; i < 450 && !err && child.exitCode === null; ++i) {
      const match = typeof ready === "function" ? await ready() : tail.match(ready);
      if (match) return match;
      await sleep(50);
    }
    throw err ?? Error(path.basename(cmd) + " not ready: " + tail);
  }
  try {
    const ports = [], builds = [];
    let installed;
    for (const id of ["owned-live-agent", "owned-live-peer"]) {
      // An explicit peer is an already isolated, forwarded test worker. Never
      // start, replace, terminate, or silently substitute it on failure.
      if (peer && id === "owned-live-peer") {
        assert.ok(Number.isSafeInteger(peer.port) && peer.port > 1024 && peer.port <= 65535 &&
          ![3000,4000,5001,5002].includes(peer.port) && !ports.includes(String(peer.port)));
        assert.match(peer.sha256, /^[0-9a-f]{64}$/);
        const build = await confirmsAgent(peer.port, id, peer.sha256, requiredSolver, false, clusterFor(id));
        assert.ok(build, "pinned peer not ready");
        if (managedOperator) assert.equal(build.arch,"x86_64");
        ports.push(String(peer.port));
        builds.push(build);
        continue;
      }
      const member = await localAgent(id);
      ports.push(member.port);
      builds.push(member.build);
    }
    // Negative control: a third real worker, not a forged descriptor. Only
    // Installer sees this replacement; the intended job pool stays unchanged.
    if (changedInstallerPool) assert.ok(peer && requiredSolver);
    const replacement = changedInstallerPool ? await localAgent("owned-inspection-alternate") : undefined;
    function clusterFor(id) {
      if (directStudy) return "owned-study-trial";
      return managedOperator ? "owned-operator-trial" : id;
    }
    async function localAgent(id) {
      const dir = path.join(root, id);
      await mkdir(dir);
      const port = String(await newPort());
      const args=["agent", "--host", host, "--port", port, "--agent-id", id, "--cluster-id", clusterFor(id)];
      let agent = binary("kyuubiki-cli");
      if (managedOperator && id==="owned-live-agent") {
        installed=await (await import("./workbench-managed-operator.shared.mjs")).installForAgent(dir,agent,{delayed});
        agent=installed.active;
        args.push("--operator-package-host-id",id,"--operator-packages-root",installed.packages,"--operator-activated-package-count","1");
      }
      const build = await launch(agent, args, dir,
        { HOME: dir, XDG_DATA_HOME: dir, XDG_STATE_HOME: dir, XDG_CACHE_HOME: dir,
          KYUUBIKI_AGENT_EXECUTION_STORE: path.join(dir, "journal") }, () => confirmsAgent(port, id, undefined, requiredSolver, false, clusterFor(id)));
      return {port, build};
    }
    const observeAgents = () => Promise.all([...builds,...(replacement?[replacement.build]:[])].map(async (build,i)=>{
      const port = ports[i] ?? replacement.port;
      const status = await confirmsAgent(port, build.id, build.os==="linux" && peer ? peer.sha256 : undefined,
        requiredSolver, true, clusterFor(build.id));
      assert.equal(status?.executable_sha256,build.executable_sha256);
      return {...status,port:Number(port)};
    }));
    const startApi = async env => launch("mix", ["run", "--no-compile", "--no-deps-check", "--no-start",
      "test/support/headless_live_server.exs"], path.join(ROOT, "apps/web"), {
      HOME: process.env.HOME, MIX_ENV: "test", KYUUBIKI_DATA_DIR: path.join(state, "library"),
      KYUUBIKI_STORAGE_BACKEND: "sqlite", SQLITE_DATABASE_PATH: path.join(state, "research.sqlite3"),
      KYUUBIKI_HEADLESS_LIVE_SCENARIO: "real_agent", KYUUBIKI_HEADLESS_LIVE_AGENT_PORT: ports[0],
      KYUUBIKI_HEADLESS_LIVE_AGENT_PEER_PORT: ports[1],
      KYUUBIKI_HEADLESS_LIVE_JOURNAL_ROOT: path.join(root, "operator-task-dispatches"), ...env,
    }, /HEADLESS_LIVE_SERVER_READY (\d+)/);
    const [, apiPort] = await startApi(transactionCut ? { KYUUBIKI_TEST_CHECKPOINT_CUT:"pause" } : {});
    const cut = transactionCut && (await import("./workbench-checkpoint-cut.shared.mjs"))
      .checkpointCut(root, owned.at(-1), async () => {
        const [, rebound] = await startApi({KYUUBIKI_TEST_CHECKPOINT_CUT:"resume", KYUUBIKI_TEST_CHECKPOINT_PORT:apiPort});
        assert.equal(rebound, apiPort);
        return owned.at(-1);
      });
    assert.ok(+apiPort > 1024 && ![3000, 4000, 5001, 5002].includes(+apiPort));
    const api = "http://" + host + ":" + apiPort;
    const port = String(await newPort());
    const frontend = "http://" + host + ":" + port;
    const served = prepareAssets ? await prepareAssets(assets, frontend) : assets;
    if (delayed) directTrial=await (await import("./workbench-direct-interrupt.shared.mjs"))
      .interruptDirectReplies(ports);
    const trialPorts=directTrial?[String(directTrial.port),ports[1]]:ports;
    if (onSaveHeld || cut) transit=await holdStudySave(api,onSaveHeld,{ observeOnly:!!cut });
    async function startGateway() {
      await launch(binary("kyuubiki-runtime"), ["serve-frontend", "--host", host, "--port", port, "--root", served,
        "--orchestrator-url", transit?.url ?? api], root,
        installed || directStudy ? {KYUUBIKI_DIRECT_MESH_ENDPOINTS:host+":"+trialPorts[peer ? 1 : 0]} : {}, /native frontend listening/);
      return owned.at(-1);
    }
    let gateway = await startGateway();
    const gatewayTrial = managedOperator && {
      async disconnect() {
        assert.ok(gateway.pid && gateway.exitCode === null && gateway.signalCode === null);
        const exit = once(gateway, "exit", { signal: AbortSignal.timeout(5000) });
        assert.ok(gateway.kill("SIGTERM"));
        await exit;
        const probe = net.connect({host,port:Number(port)});
        try {
          await assert.rejects(once(probe, "connect", {signal:AbortSignal.timeout(2000)}),
            {code:"ECONNREFUSED"});
        } finally { probe.destroy(); }
        return gateway.pid;
      },
      async restore() {
        assert.ok(gateway.exitCode !== null || gateway.signalCode !== null);
        gateway = await startGateway();
        return gateway.pid;
      }
    };
    return await use({ frontend, api, ports:trialPorts, builds, observeAgents, replacement, installed, gatewayTrial,
      directTrial, ...(cut && {cut}), ...(transit && {transit}) });
  } finally {
    if (directTrial) await directTrial.close();
    if (transit) await transit.close();
    for (const child of owned.reverse()) {
      if (!child.pid || child.exitCode !== null || child.signalCode !== null) continue;
      const exited = once(child, "exit");
      child.kill("SIGTERM");
      const timer = setTimeout(() => child.kill("SIGKILL"), 4000);
      try { await exited; } finally { clearTimeout(timer); }
    }
    await rm(root, { recursive: true, force: true });
  }
}
