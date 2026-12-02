import assert from "node:assert/strict";
import test from "node:test";
import { generateRectangularPanelMesh, generateRectangularQuadPanelMesh } from "../../src/lib/models/modeler-generators.ts";
import { REFERENCE_PANEL, type PanelKind } from "../../src/lib/models/panel-convergence.ts";
import { createPanelEdgeBinding, savedPanelEdges, type PanelEdgeEdit, type PanelModel, type PanelSide } from "../../src/lib/models/panel-edge.ts";
import { editorPanelFamily } from "../../src/lib/models/panel-editor-refinement.ts";
import { buildStudyModelPayload } from "../../src/lib/models/modeler-export.ts";
import { parsePlaygroundModel } from "../../src/lib/models/model-import.ts";

const span = {kind: "spanLoad", fromM: -1.5, toM: 0.5, x: 8, y: -4} as const;
function apply(model: PanelModel, edge: PanelSide, edit: PanelEdgeEdit) {
  const binding = createPanelEdgeBinding(model);
  binding.apply(edge, binding.inspect(edge).edgeToken, edit, next => { model = next; });
  return model;
}
function plate(kind: PanelKind) {
  const generate = kind === "plane_quad_2d" ? generateRectangularQuadPanelMesh : generateRectangularPanelMesh;
  const model = generate({...REFERENCE_PANEL, width: 1, height: 4, divisionsX: 1, divisionsY: 2, loadY: 0});
  for (const n of model.nodes) {
    n.y = n.y === 2 ? -1 : n.y - 2;
    n.load_x = n.load_y = 0;
  }
  return apply(model, "left", {kind: "supports", x: true, y: true});
}
const near = (got: number, want: number) => assert.ok(Math.abs(got-want) < 1e-12, got + " vs " + want);
const overlapping = [{fromM:-1.5,toM:0.5,x:8,y:-4},{fromM:-1.25,toM:-0.25,x:-8,y:4}];
for (const kind of ["plane_triangle_2d", "plane_quad_2d"] as const) {
  test(kind + ": overlapping signed intervals retain both load fields and a separate point load", () => {
    const bare = plate(kind);
    const loads: PanelEdgeEdit = {kind:"spanLoads",spans:structuredClone(overlapping)};
    const both = apply(bare,"right",loads);
    const model = apply(both,"right",{kind:"pointLoad",atM:-1,x:2,y:3});
    assert.equal(apply(model,"right",loads), model);
    const payload = buildStudyModelPayload(kind,{name:"Two strips",material:"70",youngsModulusGpa:70,plane:model});
    loads.spans[0].fromM = -2;
    const reopened = parsePlaygroundModel(JSON.stringify(payload));
    assert.ok(reopened.kind === kind);
    const read = createPanelEdgeBinding(reopened.model).inspect("right");
    assert.deepEqual(read.declarations[0],{kind:"spanLoads",spans:overlapping});
    assert.deepEqual(createPanelEdgeBinding(model).inspect("right").declarations,read.declarations);
    const family = editorPanelFamily(reopened.model,kind,1024);
    const singles = overlapping.map(s => editorPanelFamily(apply(bare,"right",{kind:"spanLoad",...s}),kind,1024));
    for (const factor of [1,2,4,8]) {
      const {nodes} = family.mesh(factor), [a,b] = singles.map(f => f.mesh(factor).nodes);
      nodes.forEach((n,i) => {
        const point = n.x === 1 && n.y === -1;
        near(n.load_x,a[i].load_x+b[i].load_x+(point ? 2 : 0));
        near(n.load_y,a[i].load_y+b[i].load_y+(point ? 3 : 0));
      });
      near(nodes.reduce((m,n) => m+n.x*n.load_y-n.y*n.load_x,0),3);
    }
    const replaced = apply(model,"right",span);
    assert.equal(savedPanelEdges(replaced).panel_edge_conditions?.schema_version,"kyuubiki.panel-edge-conditions/v4");
    assert.equal(createPanelEdgeBinding(replaced).inspect("right").declarations.length,2);
  });
  test(kind + ": a vertical interval conserves force and moment together with a point force on every reopened grid", () => {
    const patch = apply(plate(kind), "right", span);
    assert.deepEqual(patch.nodes.filter(n => n.x === 1).sort((a,b) => a.y-b.y).map(n => n.load_x), [0.5,6,1.5]);
    const mixed = apply(patch, "right", {kind:"pointLoad", atM:-1, x:2, y:3});
    assert.equal(apply(mixed, "right", span), mixed);
    const payload = buildStudyModelPayload(kind, {name:"Vertical strip", material:"70", youngsModulusGpa:70, plane:mixed});
    const open = parsePlaygroundModel(JSON.stringify(payload));
    assert.ok(open.kind === kind);
    const family = editorPanelFamily(open.model, kind, 1024);
    for (const factor of [1,2,4,8]) {
      const {nodes} = family.mesh(factor);
      near(nodes.reduce((sum,n) => sum+n.load_x,0), 10);
      near(nodes.reduce((sum,n) => sum+n.load_y,0), -1);
      near(nodes.reduce((sum,n) => sum+n.x*n.load_y-n.y*n.load_x,0), 5);
      assert.ok(nodes.every(n => n.x === 1 || (n.load_x === 0 && n.load_y === 0)));
    }
    const whole = apply(mixed, "right", {kind:"totalLoad", x:0, y:0});
    assert.equal(savedPanelEdges(whole).panel_edge_conditions?.schema_version, "kyuubiki.panel-edge-conditions/v3");
    assert.deepEqual(whole.nodes.filter(n => n.load_x || n.load_y).map(n => [n.y,n.load_x,n.load_y]), [[-1,2,3]]);
  });
}

test("two subcell intervals with the same centroid are distinct declarations despite identical coarse loads", () => {
  const first = { ...span, fromM: -1.875, toM: -1.125 };
  const second = { ...span, fromM: -1.625, toM: -1.375 };
  const a = apply(plate("plane_quad_2d"), "right", first);
  const b = apply(a, "right", second);
  assert.notEqual(a,b);
  assert.deepEqual(a.nodes,b.nodes);
  assert.notDeepEqual(editorPanelFamily(a,"plane_quad_2d",1024).mesh(8).nodes,
    editorPanelFamily(b,"plane_quad_2d",1024).mesh(8).nodes);
  assert.deepEqual(createPanelEdgeBinding(b).inspect("right").declarations, [second]);
});

test("reversed, empty, off-edge and conflicting interval declarations cannot be saved or replayed", () => {
  const a = apply(plate("plane_quad_2d"), "right", span);
  const payload = buildStudyModelPayload("plane_quad_2d", {name:"Bad strip", material:"70", youngsModulusGpa:70, plane:a});
  for (const [fromM,toM] of [[0,-1],[1,1],[-3,1],[0,3],[NaN,1],[0,Infinity]]) {
    assert.throws(() => apply(a, "right", {...span,fromM,toM}), /panel_edge:/);
  }
  const attachment = savedPanelEdges(a).panel_edge_conditions!;
  for (const bad of [
    {...attachment, schema_version: "kyuubiki.panel-edge-conditions/v3"},
    {...attachment, rules: [...attachment.rules,{edge:"right",edit:{kind:"totalLoad",x:8,y:-4}}]},
    {...attachment, rules: [{edge:"right",edit:{...span,toM:1}}]},
  ]) assert.throws(() => parsePlaygroundModel(JSON.stringify({...payload,panel_edge_conditions:bad})), /panel_edge:/);
});

test("multi-span validates the entire list before committing, including schema, duplicate footprints and resource bounds", () => {
  const edit = {kind:"spanLoads" as const,spans:overlapping};
  const model = apply(plate("plane_quad_2d"),"right",edit);
  const binding = createPanelEdgeBinding(model), token = binding.inspect("right").edgeToken;
  for (const spans of [[],Array.from({length:17},(_,i) => ({...overlapping[0],fromM:-2+i/100})),
    [overlapping[0],{...overlapping[0],y:99}], [overlapping[0],{...overlapping[1],toM:3}],
    [{...overlapping[0],fromM:0.75}], [{...overlapping[0],x:NaN}]]) {
    assert.throws(() => binding.apply("right",token,{kind:"spanLoads",spans},() => assert.fail("partial commit")),/panel_edge:/);
  }
  assert.deepEqual(binding.inspect("right").declarations,[edit]);
  const payload = buildStudyModelPayload("plane_quad_2d",{name:"Bad list",material:"70",youngsModulusGpa:70,plane:model});
  const saved = savedPanelEdges(model).panel_edge_conditions!;
  for (const bad of [{...saved,schema_version:"kyuubiki.panel-edge-conditions/v4"},
    {...saved,rules:[...saved.rules,{edge:"right",edit:span}]},
    {...saved,rules:[{edge:"right",edit:{...edit,spans:[overlapping[0]]}}]}]) {
    assert.throws(() => parsePlaygroundModel(JSON.stringify({...payload,panel_edge_conditions:bad})),/panel_edge:/);
  }
});

test("16 touching bands tile the full edge without double-counting their common endpoints", () => {
  const bare = plate("plane_quad_2d");
  const spans = Array.from({length:16}, (_,i) => ({fromM:-2+i/4,toM:-2+(i+1)/4,x:0.5,y:0.25}));
  const tiled = editorPanelFamily(apply(bare,"right",{kind:"spanLoads",spans}),"plane_quad_2d",1024);
  const whole = editorPanelFamily(apply(bare,"right",{kind:"totalLoad",x:8,y:4}),"plane_quad_2d",1024);
  for (const f of [1,2,4,8]) {
    const ref = whole.mesh(f).nodes;
    tiled.mesh(f).nodes.forEach((n,i) => { near(n.load_x,ref[i].load_x); near(n.load_y,ref[i].load_y); });
  }
});
