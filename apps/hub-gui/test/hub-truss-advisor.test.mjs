import test from "node:test";
import assert from "node:assert/strict";
import { createTrussAdvisor, trussCard } from "../ui/hub-truss-advisor.js";
import { trussSummary } from "../ui/shared/truss-study.js";

const brief = { spanMm:600, displacementMm:0.35, stressMPa:35, forcesN:[[0,-150],[40,-110]], calls:3 };
const trial = (factor, mm, stress) => ({
  design:{ nodes:[[0,0],[600,0],[300,180]], pin:0, roller:1, loadNode:2, modulusGPa:69,
    bars:[[0,1,5*factor],[0,2,10*factor],[1,2,15*factor]] },
  results:[{ maxMm:mm, peakMPa:0, stressesMPa:[0,0,0] },
    { maxMm:0, peakMPa:stress, stressesMPa:[0,-stress,0] }],
});
const payload = card => JSON.parse(card.messages[1].content);

test("uniform options use the controlling load and metric, not the last load alone", () => {
  for (const current of [trial(1,0.7,1), trial(1,0.1,70)]) {
    const { next } = payload(trussCard("test", brief, [current]));
    assert.equal(next.worstRatio, 2);
    assert.equal(next.uniform.tryScaleAll.length, 3);
    for (const k of next.uniform.tryScaleAll) assert.ok(k > 2 && k <= 2.16);
    assert.equal(trussSummary(brief,current).pass, false);
    assert.deepEqual(payload(trussCard("test", brief, [current], "repeat")).tryScaleAll, next.uniform.tryScaleAll);
  }
});

test("uniform estimates respect prior pass volume, tried areas and the real section ceiling", () => {
  const trials = [trial(2.08,0.33654,1), trial(1,0.7,1)];
  const { next } = payload(trussCard("test", brief, trials));
  assert.ok(next.uniform.tryScaleAll.length);
  for (const k of next.uniform.tryScaleAll) assert.ok(k > 2 && k < 2.08);
  const tried = [trial(2.02,0.34654,1), trial(1,0.7,1)];
  const options = payload(trussCard("test", brief, tried)).next.uniform.tryScaleAll;
  assert.ok(options.every(k => k !== 2.02));
  const huge = trial(600,0.7,1);
  assert.deepEqual(payload(trussCard("test", brief, [huge])).next.uniform.tryScaleAll, []);
  const exact = trial(1,0.35,35);
  assert.deepEqual(payload(trussCard("test", brief, [exact])).next.uniform.tryScaleAll, []);
});

test("only a model decision changes the draft, even after duplicate proposals", async () => {
  for (const reply of [{scaleAll:2.5}, {areasMm2:[10,15,28]}, {areasMm2:[]}]) {
    const records = [], before = [], current = trial(1,0.7,1);
    let calls = 0;
    const decide = createTrussAdvisor({
      connection:{protocol:"chat"}, brief, goal:"test", signal:new AbortController().signal, current:()=>true,
      record:entry=>records.push(entry), onAttempt:()=>{},
      request:async () => JSON.stringify(++calls === 1 ? {scaleAll:1} : reply),
    });
    const result = await decide([current], async () => before.push(true));
    assert.deepEqual(records.map(item=>item.rejected), ["repeat",undefined]);
    assert.equal(before.length, 2);
    assert.equal(result.call, 2);
    if (reply.areasMm2?.length === 0) assert.equal(result.design, null);
    else assert.deepEqual(result.design.bars.map(b=>b[2]), reply.areasMm2 ?? [12.5,25,37.5]);
    assert.deepEqual(current, trial(1,0.7,1));
  }
});

test("successful scale repair survives into the next card, not the next study", async () => {
  const cards = [];
  const build = () => createTrussAdvisor({
    connection:{protocol:"chat"}, brief:{...brief,calls:5}, goal:"test",
    signal:new AbortController().signal, current:()=>true, record:()=>{}, onAttempt:()=>{},
    request:async card => {
      const data = payload(card);
      cards.push(data);
      return JSON.stringify(cards.length === 1 ? {scaleAll:1} :
        data.tryScaleAll?.length ? {scaleAll:data.tryScaleAll[0]} : {areasMm2:[]});
    },
  });
  const decide = build(), trials = [trial(1,0.7,10)];
  const proposal = await decide(trials, async()=>{});
  const k = proposal.design.bars[0][2]/5;
  assert.ok(k>2);
  trials.push(trial(k,0.7/k,10/k));
  const better = await decide(trials, async()=>{});
  assert.ok(better.design.bars[0][2] < proposal.design.bars[0][2]);
  assert.ok(!cards[0].range && cards[1].fix && cards[1].range && cards[2].range);
  assert.equal(cards[2].fix, undefined);
  assert.equal(cards[2].checked.length, 2);
  assert.ok(!JSON.stringify(cards[2]).includes("areasMm2"));
  await build()(trials, async()=>{});
  assert.ok(cards[3].current && !cards[3].range);
  const noRoom = payload(trussCard("test", brief, [trial(1,0.35,35)], null, null, true));
  assert.ok(noRoom.current && !noRoom.range);
});
