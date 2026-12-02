import assert from "node:assert/strict";
import test from "node:test";
import { createPanelEdgeBinding, savedPanelEdges, panelRules, legacyPanelCorners, restorePanelEdges,
  applyPanelModelUpdate, type PanelModel, type PanelSide, type PanelEdgeEdit } from "../../src/lib/models/panel-edge.ts";
import { editorPanelFamily } from "../../src/lib/models/panel-editor-refinement.ts";
import { REFERENCE_PANEL } from "../../src/lib/models/panel-convergence.ts";
import { generateRectangularPanelMesh, generateRectangularQuadPanelMesh } from "../../src/lib/models/modeler-generators.ts";

function apply(m: PanelModel, side: PanelSide, op: PanelEdgeEdit) {
  const b = createPanelEdgeBinding(m);
  b.apply(side,b.inspect(side).edgeToken,op,n => { m=n; }); return m;
}
const forces = (x:number,y:number) => ({kind:"totalLoad" as const,x,y});
const supports = {kind:"supports" as const,x:true,y:true};
const corner = (m: PanelModel) => {
  const n = m.nodes.find(n => n.x===1 && n.y===1)!; return [n.load_x,n.load_y];
};
const near = (a:number,b:number) => assert.ok(Math.abs(a-b)<1e-11, a+" vs "+b);

for (const kind of ["plane_triangle_2d","plane_quad_2d"] as const) {
  const generate = kind === "plane_quad_2d" ? generateRectangularQuadPanelMesh : generateRectangularPanelMesh;
  const bare = () => apply(generate({...REFERENCE_PANEL,width:1,height:1,divisionsX:2,divisionsY:2,loadY:0}),"left",supports);
  test(kind+": corner is independent of edge order and a point force is added exactly once", () => {
    const top: PanelEdgeEdit = {kind:"spanLoads",spans:[{fromM:0,toM:0.5,x:-2,y:0},{fromM:0.75,toM:1,x:1,y:-4}]};
    const right: PanelEdgeEdit = {kind:"spanLoad",fromM:0.625,toM:1,x:6,y:3};
    const point: PanelEdgeEdit = {kind:"pointLoad",atM:1,x:-3,y:2};
    const t = apply(bare(),"top",top), r = apply(bare(),"right",right);
    const a = apply(apply(t,"right",right),"top",point);
    const b = apply(apply(apply(bare(),"right",point),"right",right),"top",top);
    assert.deepEqual(a.nodes,b.nodes);
    assert.equal(apply(a,"top",top),a);
    const attachment = savedPanelEdges(a).panel_edge_conditions!;
    assert.equal(attachment.schema_version,"kyuubiki.panel-edge-conditions/v6");
    const opened = structuredClone(a);
    restorePanelEdges(opened,attachment);
    const families = [t,r,a,b,opened].map(m => editorPanelFamily(m,kind,4096));
    for (const factor of [1,2,4,8]) {
      const [tm,rm,forward,reverse,reopened] = families.map(f => f.mesh(factor));
      assert.deepEqual(forward.nodes,reverse.nodes); assert.deepEqual(reopened.nodes,forward.nodes);
      let x=0,y=0,m=0;
      forward.nodes.forEach((n,i) => {
        const c = n.x===1 && n.y===1;
        near(n.load_x,tm.nodes[i].load_x+rm.nodes[i].load_x+(c ? -3 : 0));
        near(n.load_y,tm.nodes[i].load_y+rm.nodes[i].load_y+(c ? 2 : 0));
        x+=n.load_x; y+=n.load_y; m+=n.x*n.load_y-n.y*n.load_x;
      });
      near(x,2); near(y,1); near(m,2-4*0.875-1+3-6*0.8125+5);
    }
    // Addressing the same physical corner via another side must not introduce another point force.
    assert.throws(() => apply(a,"right",point),/only one point load/);
    const cleared = apply(a,"top",forces(0,0));
    const [rx,ry]=corner(r); assert.deepEqual(corner(cleared),[rx-3,ry+2]);
    assert.deepEqual(corner(apply(cleared,"top",{...point,x:0,y:0})),[rx,ry]);
  });
  test(kind+": four loaded boundaries cancel opposite corner shares without losing the edges", () => {
    let m=bare();
    for (const side of ["right","left","top","bottom"] as const) {
      m=apply(m,side,side==="right" || side==="left" ? forces(4,8) : forces(-4,-8));
    }
    const family=editorPanelFamily(m,kind,1024);
    for (const f of [1,2,4]) {
      const nodes=family.mesh(f).nodes;
      const corners=nodes.filter(n => [0,1].includes(n.x) && [0,1].includes(n.y));
      assert.equal(corners.length,4); assert.ok(corners.every(n => !n.load_x && !n.load_y));
      assert.ok(nodes.some(n => n.load_y>0) && nodes.some(n => n.load_y<0));
      near(nodes.reduce((s,n) => s+n.load_y,0),0);
    }
  });
}

test("legacy adjacent loads reopen unchanged; an explicit distribution edit upgrades all shared corners", () => {
  const model=apply(apply(apply(generateRectangularQuadPanelMesh({...REFERENCE_PANEL,width:1,height:1,
    divisionsX:1,divisionsY:1,loadY:0}),"left",supports),"top",forces(2,4)),"right",forces(8,6));
  assert.deepEqual(corner(model),[5,5]);
  const attachment=savedPanelEdges(model).panel_edge_conditions!;
  const legacy={...attachment,schema_version:"kyuubiki.panel-edge-conditions/v1"};
  const old=structuredClone(model);
  Object.assign(old.nodes.find(n => n.x===1 && n.y===1)!,{load_x:4,load_y:3});
  assert.throws(() => restorePanelEdges(old,attachment),/disagrees/);
  assert.throws(() => restorePanelEdges(structuredClone(model),legacy),/disagrees/);
  restorePanelEdges(old,legacy);
  assert.deepEqual(savedPanelEdges(old).panel_edge_conditions,legacy); assert.deepEqual(corner(old),[4,3]);
  const withSupports=apply(old,"bottom",{...supports,x:false});
  assert.ok(legacyPanelCorners(applyPanelModelUpdate(withSupports,m => ({...m}))));
  assert.equal(createPanelEdgeBinding(withSupports).inspect("right").legacyCorners,true);
  assert.throws(() => editorPanelFamily(old,"plane_quad_2d",1024),/legacy shared corners/);
  assert.throws(() => apply(old,"top",{kind:"pointLoad",atM:1,x:0,y:1}),/reapply/);
  const upgraded=apply(old,"right",forces(8,6));
  assert.deepEqual(corner(upgraded),[5,5]); assert.deepEqual(panelRules(upgraded),panelRules(model));
  assert.deepEqual(savedPanelEdges(upgraded).panel_edge_conditions,attachment);
  assert.deepEqual(corner(editorPanelFamily(upgraded,"plane_quad_2d",1024).mesh(2)),[2.5,2.5]);
  assert.ok(legacyPanelCorners(old)); assert.deepEqual(corner(old),[4,3]);
});
