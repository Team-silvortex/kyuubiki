// Test-only cut between a real receipt INSERT and COMMIT. The API process,
// SQLite file, application home and ports all belong to this one run.
import assert from "node:assert/strict";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { DatabaseSync } from "node:sqlite";

const uncommitted = [1, 0, 0, 0];
export function checkpointCut(root, server, resumeApi) {
  assert.match(path.basename(root), /^kyuubiki-study-[a-zA-Z0-9]{6}$/);
  const file = path.join(root, "receipt-in-transaction.json");
  const proof = {};
  function outside(expected=uncommitted) {
    const db = new DatabaseSync(path.join(root, "research.sqlite3"), {readOnly:true});
    try {
      const counts = ["projects", "models", "model_versions", "checkpoint_requests"]
        .map(t => db.prepare("select count(*) as n from kyuubiki_"+t).get().n);
      assert.deepEqual(counts, expected);
      return counts;
    } finally {
      db.close();
    }
  }

  return {
    proof,
    async entered(signal) {
      for (let i=0; i<45000; i++) {
        signal?.throwIfAborted();
        assert.equal(server.exitCode ?? server.signalCode, null, "owned service already exited");
        let marker;
        try { marker = await readFile(file, "utf8"); }
        catch (e) {
          if (e.code!=="ENOENT") throw e;
          await sleep(20, undefined, {signal});
          continue;
        }
        const {pid, at, counts} = JSON.parse(marker);
        assert.equal(pid, String(server.pid));
        assert.deepEqual(counts, [1,1,1,1]);
        Object.assign(proof, {writerPid:server.pid, inserted:at, writerCounts:counts, externalBefore:outside()});
        return;
      }
      throw Error("no receipt reached the transaction cut");
    },
    async stop() {
      assert.ok(proof.inserted && !proof.stopped && server.pid===proof.writerPid);
      assert.equal(server.exitCode ?? server.signalCode, null);
      assert.ok(Date.now()-proof.inserted < 10_000, "missed transaction window");
      const exited = once(server, "exit");
      assert.ok(server.kill("SIGKILL"));
      assert.deepEqual(await exited, [null,"SIGKILL"]);
      proof.stopped = Date.now();
      assert.ok(proof.stopped >= proof.inserted && proof.stopped-proof.inserted < 15_000);
      proof.externalAfter = outside();
    },
    async restore() {
      assert.ok(proof.stopped && !proof.restored);
      const next = await resumeApi();
      assert.notEqual(next.pid, server.pid);
      Object.assign(proof, {restored:Date.now(), readerPid:next.pid, externalRestored:outside()});
    },
    outside,
  };
}
