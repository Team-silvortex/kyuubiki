import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { checkLeseReceipt, executeBrowserLese } from "./leselang-browser-bridge.shared.mjs";
import { describeLeselang, leseWorker } from "./leselang-version.shared.mjs";

export const describe = page => page.evaluate(() => window.__kyuubikiWorkflowParameterLese.describe());
export const begin = (page, grant) => page.evaluateHandle(g => window.__kyuubikiWorkflowParameterLese.open(g), grant);

export async function parameterRunner(page, root) {
  const version = await describeLeselang(root);
  const { createNodeAgentTransport } = await import(pathToFileURL(path.join(root, "packages/javascript/dist/node/index.js")));
  let completed = 0;
  async function visit(name, candidate, inspect, options = {}) {
    const access = candidate === undefined ? "read" : "propose";
    const file = access === "read" ? "observe-workflow-parameter.lese" : "propose-workflow-parameter.lese";
    const program = await readFile(new URL("../../apps/frontend/examples/leselang/" + file, import.meta.url), "utf8");
    const card = await describe(page);
    assert.ok(card);
    const grant = { binding: card.binding, name, access };
    const bridge = await begin(page, grant);
    const { scope, card: task } = await bridge.evaluate(v => ({ scope: v.scope, card: v.card }));
    assert.deepEqual(task.controls, access === "read" ? ["receipt"] : ["receipt", "parameter", "propose"]);
    const carrier = createNodeAgentTransport({ executable: leseWorker(root), catalog: raw => raw });
    try {
      const result = await executeBrowserLese({ bridge, carrier, scope, program, args: access === "read" ? {} : { candidate },
        beforeClick: options.beforeClick });
      const { receipt } = checkLeseReceipt(result, access === "read");
      const observed = result.report.result.value;
      assert.equal(receipt.instance, card.instance);
      assert.equal(receipt.name, grant.name);
      assert.deepEqual(await bridge.evaluate((v, text) => v.verify(text), observed), receipt);
      completed++;
      const confirm = (echo = observed) => bridge.evaluate((v, text) => v.confirm(text), echo);
      await inspect(receipt, confirm);
    } finally {
      await carrier.close(scope);
      await bridge.evaluate(v => v.close());
      await bridge.dispose();
    }
  }

  return { version, visit, get completed() { return completed; } };
}
