import assert from "node:assert/strict";
import { runPanelLese } from "./workbench-panel-leselang.shared.mjs";

const spans = [{fromM:-0.094,toM:-0.082,x:0,y:-4}, {fromM:-0.028,toM:-0.004,x:0,y:4}];
export const multiSpanEdit = {kind:"spanLoads",spans};
export async function setMultipleIntervals(page, card, invoke, inspect) {
  await card.getByLabel("Straight edge").selectOption("top");
  await card.getByLabel("Replace").selectOption("spanLoads");
  for (const s of spans) {
    await card.getByLabel("From (m)").fill(String(s.fromM));
    await card.getByLabel("To (m)").fill(String(s.toM));
    await card.getByLabel("Fy (N)").fill(String(s.y));
    await card.getByRole("button",{name:"Add interval",exact:true}).click();
    await card.getByRole("status").filter({hasText:"Multiple uniform load intervals: " + (spans.indexOf(s)+1)}).waitFor();
  }
  await card.getByLabel("Load interval",{exact:true}).selectOption("1");
  await card.getByLabel("Fy (N)").fill("2");
  await card.getByRole("button",{name:"Update interval"}).click();
  assert.equal((await inspect("top")).declarations[0].spans[1].y, 2);
  await card.getByLabel("Load interval",{exact:true}).selectOption("1");
  await card.getByRole("button",{name:"Remove interval"}).click();
  assert.deepEqual((await inspect("top")).declarations, [{kind:"spanLoads",spans:spans.slice(0,1)}]);
  const boundary = {edge:"top", edit:multiSpanEdit};
  if (process.env.KYUUBIKI_LESELANG_ROOT) {
    const receipt = await runPanelLese(page, process.env.KYUUBIKI_LESELANG_ROOT, "apply-panel-edge.lese", boundary);
    assert.equal(JSON.parse(receipt.value).changed, true);
  } else await invoke(page, "model/applyPanelEdge", {...boundary,edgeToken:(await inspect("top")).edgeToken});
}

export function checkMultiSpanMesh(mesh) {
  const top = mesh.nodes.filter(n => n.y === 0.02).sort((a,b) => a.x-b.x);
  assert.ok(mesh.nodes.every(n => !n.load_x && (n.y === 0.02 || !n.load_y)));
  // Independent virtual-work check: test each nodal hat against each signed load.
  for (const [i,n] of top.entries()) {
    let want = 0;
    for (const other of [top[i-1],top[i+1]]) if (other) {
      for (const s of spans) {
        const a = Math.max(s.fromM,Math.min(n.x,other.x)), b = Math.min(s.toM,Math.max(n.x,other.x));
        if (a >= b) continue;
        const mid = (a+b)/2;
        want += s.y * (b-a)/(s.toM-s.fromM) * (mid-other.x)/(n.x-other.x);
      }
    }
    assert.ok(Math.abs(n.load_y-want)<1e-12, "wrong load at x=" + n.x);
  }
  assert.ok(Math.abs(top.reduce((m,n) => m+(n.x+0.1)*n.load_y,0)-0.288)<1e-12);
}
