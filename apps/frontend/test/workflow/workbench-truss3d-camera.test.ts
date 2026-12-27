import assert from "node:assert/strict";
import test from "node:test";
import { focusTruss3d, TRUSS3D_ZOOM, zoomTruss3dAt } from "../../src/components/workbench/workbench-truss3d-camera";
import { buildProjectedBounds, cameraForPreset, projectTruss3dPoint } from "../../src/components/workbench/workbench-viewport-core";
import { modelingSceneFixture } from "../support/modeling-fixtures";
import { placeTruss3dLabels, placeTruss3dReadout } from "../../src/components/workbench/workbench-truss3d-readout";
const near = (a: number, b: number, tolerance = 1e-6) => assert.ok(Math.abs(a - b) < tolerance, `${a} != ${b}`);

test("front-view support IDs move apart; dense selections keep the active label first", () => {
  const clip = { x: 48, y: 76, width: 884, height: 340 };
  const first = { index: 0, id: "n0", x: 444, y: 390 };
  const labels = placeTruss3dLabels([first, { ...first, index: 2, id: "n2", x: 457 }], clip);
  assert.equal(labels.size, 2);
  assert.equal(labels.get(0)?.anchor, "end");
  assert.equal(labels.get(2)?.anchor, "start");
  const dense = Array.from({ length: 12 }, (_, index) => ({ ...first, index, id: "n" + index }));
  assert.deepEqual([...placeTruss3dLabels(dense, clip).keys()], [0, 1]);
  assert.equal(placeTruss3dLabels([{ ...first, x: 898 }], clip, {x:690, y:320, width:222, height:88}).size, 0);
});

test("readout avoids the focused bracket joint even without labels, with absolute LOD indices", () => {
  const clip = { x: 48, y: 76, width: 884, height: 340 };
  const points = [[415,146],[202,278],[778,366]].map(([x,y],i) => ({index:i*45001,point:{x,y}}));
  const card = placeTruss3dReadout(points, clip, 3, new Set([0,45001,90002]), 0);
  for (const {point} of points) assert.ok(point.x < card.x - 9 || point.x > card.x + card.width + 9 ||
    point.y < card.y - 9 || point.y > card.y + card.height + 9);
  const blocked = { index:4, id:"n4", x:card.x+100, y:card.y+30 };
  assert.equal(placeTruss3dLabels([blocked], clip, card).size, 0);
  const clear = placeTruss3dReadout([], clip, 5, new Set(), null);
  assert.ok(clear.x > 600 && clear.y + clear.height < 406);
});

test("a dense viewport protects the selected node over unselected nodes in other corners", () => {
  const clip = { x: 48, y: 76, width: 884, height: 340 };
  const points = [[778,366],[780,145],[150,135],[180,350],[790,250],[100,242]]
    .map(([x,y],i) => ({index:8500+i,point:{x,y}}));
  for (const primary of [null,8500]) {
    const card = placeTruss3dReadout(points, clip, 3, new Set(primary === null ? [8500] : []), primary);
    assert.ok(card.x + card.width < 768 || card.y + card.height < 356);
    assert.ok(card.x >= clip.x && card.y >= clip.y + 28 && card.y + card.height < 406);
  }
});

test("a dense multi-selection moves the card away from all highlighted points, not the camera", () => {
  const clip = { x: 48, y: 76, width: 884, height: 340 };
  const points = Array.from({ length: 144 }, (_, i) => ({
    index: i * 3 + 2, point: { x: 190 + i % 16 * 40, y: 146 + Math.floor(i / 16) * 27.5 },
  }));
  const selected = new Set(points.map(p => p.index));
  const card = placeTruss3dReadout(points, clip, 3, selected, 2);
  for (const { point } of points) assert.ok(point.x < card.x - 9 || point.x > card.x + card.width + 9 ||
    point.y < card.y - 9 || point.y > card.y + card.height + 9);
  assert.ok(card.y > 16 && card.x > 300 && card.x + card.width < 560);
  const clear = placeTruss3dReadout(points.slice(0, 2), clip, 3, selected, 2);
  assert.ok(clear.x > 600 && clear.y > clip.y);
});

test("wheel zoom keeps the world point under the cursor in both projections", () => {
  const nodes = modelingSceneFixture(40).displayTruss3dNodes;
  const camera = { ...cameraForPreset("iso"), panX: 12, panY: -8 }, bounds = buildProjectedBounds(nodes, camera);
  for (const mode of ["ortho", "persp"] as const) {
    const before = projectTruss3dPoint(nodes[27], bounds, camera, mode);
    const zoomed = zoomTruss3dAt(camera, before, -200);
    const after = projectTruss3dPoint(nodes[27], bounds, zoomed, mode);
    near(before.x, after.x); near(before.y, after.y);
    const restored = zoomTruss3dAt(zoomed, before, 200);
    near(restored.zoom, camera.zoom); near(restored.panX, camera.panX); near(restored.panY, camera.panY);
  }
});

test("large zoom is bounded, zero/nonfinite input is inert and wheel units are normalized", () => {
  const camera = cameraForPreset("front"), point = { x: 600, y: 250 };
  for (const delta of [0, NaN, Infinity]) assert.equal(zoomTruss3dAt(camera, point, delta), camera);
  assert.deepEqual(zoomTruss3dAt(camera, point, -10, 1), zoomTruss3dAt(camera, point, -160, 0));
  assert.equal(zoomTruss3dAt({ ...camera, zoom: 1023 }, point, -1e6).zoom, TRUSS3D_ZOOM.max);
  assert.equal(zoomTruss3dAt({ ...camera, zoom: 0.09 }, point, 1e6).zoom, TRUSS3D_ZOOM.min);
});

test("perspective is invariant under model translation and unit scale, without the old y=-8 singularity", () => {
  const base = modelingSceneFixture(20).displayTruss3dNodes;
  for (const preset of ["front", "iso", "top", "right"] as const) {
    const camera = cameraForPreset(preset), bounds = buildProjectedBounds(base, camera);
    for (const scale of [1e-4, 1, 1e6]) {
      const nodes = base.map((n) => ({ ...n, x: n.x * scale + 1e6, y: n.y * scale - 8, z: n.z * scale - 1e6 }));
      const translatedBounds = buildProjectedBounds(nodes, camera);
      for (let i = 0; i < base.length; i++) {
        const a = projectTruss3dPoint(base[i], bounds, camera, "persp");
        const b = projectTruss3dPoint(nodes[i], translatedBounds, camera, "persp");
        near(a.x, b.x, 0.001); near(a.y, b.y, 0.001);
      }
    }
  }
});

test("single-joint focus keeps the compact truss visible but never traverses a large model", () => {
  const nodes = [{x:0,y:0,z:0},{x:1.2,y:0,z:0},{x:.1,y:1,z:0},{x:.35,y:.3,z:1}];
  for (const preset of ["front", "top", "right", "iso"] as const) {
    for (const projection of ["ortho","persp"] as const) {
      const camera = cameraForPreset(preset), bounds = buildProjectedBounds(nodes, camera);
      for (const selected of nodes) {
        const focused = focusTruss3d(camera,bounds,projection,[selected],nodes);
        const center = projectTruss3dPoint(selected,bounds,focused,projection);
        near(center.x,490); near(center.y,256);
        for (const node of nodes) {
          const p=projectTruss3dPoint(node,bounds,focused,projection);
          assert.ok(Math.abs(p.x-490)<370 && Math.abs(p.y-256)<140);
        }
      }
      const large=new Proxy(new Array(1_000_000),{
        get(target,key) { if (key==="length") return target.length; throw Error("full traversal"); },
      });
      assert.equal(focusTruss3d(camera,bounds,projection,[nodes[3]],large).zoom,8);
    }
  }
});

test("focus fits a local selection, and empty selection returns to full-model fit", () => {
  const nodes = modelingSceneFixture(10_000).displayTruss3dNodes;
  const camera = cameraForPreset("top"), bounds = buildProjectedBounds(nodes, camera);
  const selected = nodes.slice(5000, 5004), focused = focusTruss3d(camera, bounds, "ortho", selected);
  assert.ok(focused.zoom > 2.8);
  for (const n of selected) {
    const p = projectTruss3dPoint(n, bounds, focused, "ortho");
    assert.ok(p.x >= 180 && p.x <= 800 && p.y >= 140 && p.y <= 370);
  }
  assert.deepEqual(focusTruss3d(focused, bounds, "ortho", []), camera);
});
