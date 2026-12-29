import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import test from "node:test";
import { localStudyScripts, readStudyBundle } from "../../src/lib/api/beam-mission-client.ts";
import { emptyProjectLese } from "../../src/lib/projects/project-lese.ts";
import { mountEditorStudy } from "../../src/lib/scripting/editor-study-port.ts";
import { localStudyVisit } from "../../src/lib/scripting/lese-field-visit.ts";

test("releasing a view cancels archive reads but never cancels or replays a submitted write", async t => {
  const controller = new AbortController();
  const issued: { method: string; signal: AbortSignal }[] = [];
  let commit!: () => void;
  const accepted = new Promise<void>(resolve => { commit = resolve; });
  const lese = emptyProjectLese();
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    const method = init.method ?? "GET";
    const signal = init.signal!;
    issued.push({ method, signal });
    if (method === "GET") return new Promise((_resolve, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    });
    assert.equal(method, "PATCH");
    await accepted;
    return Response.json({ script_set: { project_id: "p", revision: 1, lese } });
  });
  const archive = localStudyScripts(controller.signal);
  const storage = archive.open("p", []);
  const reads = Promise.allSettled([
    archive.checkImport(), storage.read(), readStudyBundle("p", controller.signal),
  ]);
  const write = storage.save(0, lese);
  controller.abort();
  commit();
  assert.deepEqual((await reads).map(result => result.status), ["rejected","rejected","rejected"]);
  await assert.rejects(write, /authority/);
  await assert.rejects(storage.save(0, lese), /authority/);
  assert.deepEqual(issued.map(({method,signal}) => [method,signal.aborted]),
    [["GET",true],["GET",true],["GET",true],["PATCH",false]]);
});

for (const kind of ["field", "stand"] as const) {
  for (const stop of ["hidden timer", "replaced", "pagehide", "closed"] as const) {
    test(kind + " visits cannot inherit or renew a lost host grant: " + stop, t => {
      let now = 1_000_000, closed = 0;
      t.mock.method(Date, "now", () => now);
      const previous = globalThis.window;
      const gui = { surface:"workbench" };
      const timers = new Set<() => void>();
      const host = Object.assign(new EventTarget(), {
        location: new URL("http://127.0.0.1:3000/?newProject=blank" + (kind === "stand" ? "&study=stand-script" : "")),
        localStorage: { getItem: () => null },
        __kyuubikiGui: gui,
        setTimeout(fn: () => void, ms: number) {
          assert.equal(ms, 600_000);
          timers.add(fn);
          return fn;
        },
        clearTimeout(fn: () => void) { timers.delete(fn); },
      });
      globalThis.window = host as unknown as Window & typeof globalThis;
      try {
        const session = localStudyVisit(kind, (_reads, valid) => ({ valid, close() { closed++; } }));
        assert.ok(session.valid());
        if (stop === "hidden timer") {
          now += 600_000; // Browser timer did not get a turn.
          assert.equal(session.valid(), false);
          now -= 600_000;
        } else if (stop === "replaced") {
          host.__kyuubikiGui = { ...gui };
          assert.equal(session.valid(), false);
          host.__kyuubikiGui = gui;
        } else if (stop === "pagehide") {
          host.dispatchEvent(new Event("pagehide"));
          host.dispatchEvent(new Event("pageshow"));
        } else session.close();
        assert.equal(session.valid(), false);
        session.close();
        assert.equal(closed, 1);
        assert.equal(timers.size, 0);
        assert.equal(getEventListeners(host, "pointerdown").length, 0);
      } finally {
        if (previous) globalThis.window = previous;
        else Reflect.deleteProperty(globalThis, "window");
      }
    });
  }
}

for (const step of ["pulse", "timer", "choice", "settle"] as const) {
  test("editor grant follows the attached view while awaiting the planner: " + step, async t => {
    const previous = globalThis.window;
    const sent: string[] = [];
    let tick!: () => void, closed = 0, writes = 0, latePaints = 0;
    const gui = {
      state: () => ({ projectCatalogLoaded: true, healthStatus: "ok" }),
      async invoke() { writes++; },
    };
    const path = "/research/test?study=synthetic", protocol = "test-study";
    const host = Object.assign(new EventTarget(), {
      location: new URL("http://127.0.0.1:3000" + path + "&desktopLanguage=en"),
      parent: {}, document: new EventTarget(), localStorage: { getItem: () => null },
      setInterval(fn: () => void) { tick = fn; return 1; }, clearInterval() {},
      __kyuubikiGui: gui,
    });
    const port = {
      postMessage({type}: {type: string}) { sent.push(type); },
      close() { closed++; },
      onmessage(_: {data: object}) {},
    };
    t.mock.method(globalThis, "fetch", async (url: string) => {
      assert.equal(url, "/api/health");
      return Response.json({service:"kyuubiki-orchestrator", status:"ok", transport:{solver_agents:[{}]}});
    });
    globalThis.window = host as unknown as Window & typeof globalThis;
    const runner = mountEditorStudy(window, {
      editor() {}, open() {}, revealInspector() {}, invalidateSelection() {},
      render() { if (host.__kyuubikiGui !== gui) latePaints++; },
    }, {
      path, protocol, parse() {},
      async drive(_, controls) {
        await controls.decide();
        await controls.host.invoke("model/save");
      },
    })!;
    const receive = (type: string) => port.onmessage({data: {type, phase:"done", confirmStudy:true}});
    const turn = () => new Promise<void>(resolve => setImmediate(resolve));
    try {
      host.dispatchEvent(Object.assign(new Event("message"), {
        source: host.parent, origin: "tauri://localhost", ports: [port],
        data: { operation: "begin", type: protocol, approvedAt: Date.now() },
      }));
      await turn();
      assert.deepEqual(sent, ["decide"]);
      if (step === "settle") {
        receive("choice");
        await turn();
        tick();
        receive("pulse");
        receive("settled");
        assert.deepEqual(sent, ["decide", "end", "pong", "committed"]);
        assert.equal(writes, 1);
      } else {
        host.__kyuubikiGui = { ...gui };
        if (step === "timer") tick();
        else receive(step);
        assert.deepEqual([...sent], ["decide", "leaving"]);
        host.__kyuubikiGui = gui;
        receive("choice");
        receive("pulse");
        await turn();
        assert.equal(writes, 0);
        assert.deepEqual(sent, ["decide", "leaving"]);
      }
      assert.equal(latePaints, 0);
      assert.equal(closed, 1);
    } finally {
      runner.dispose();
      if (previous) globalThis.window = previous;
      else Reflect.deleteProperty(globalThis, "window");
    }
  });
}
