import {test} from "node:test";
import assert from "node:assert/strict";
import {planeFieldLabel,planeFieldLegend,planeFieldMax,planeResultFieldValue} from "../../src/components/workbench/workbench-plane-field.ts";
import {compatiblePlaneField,prioritizedPlaneFields} from "../../src/components/workbench/workbench-result-field-priority.ts";
import {planeStressFill,type PlaneElement,type PlaneNode} from "../../src/components/workbench/workbench-viewport-core.ts";
import {buildPlaneElementReadout,buildPlaneNodeReadout} from "../../src/components/workbench/workbench-plane-readout.ts";

const language={averageTemperature:"Average temperature",maxTemperature:"Max temperature",
  temperatureDelta:"Temperature delta",electricFieldMagnitude:"Electric field magnitude",
  planeViewVonMises:"von Mises"} as Parameters<typeof planeFieldLabel>[0];

test("2D: after switching models a field from another physics family cannot control fill or legend",()=>{
  for (const shape of ["triangle","quad"] as const) {
    const electric=compatiblePlaneField(`electrostatic_plane_${shape}_2d`,"von_mises");
    assert.equal(electric,"electric_field_magnitude");
    assert.equal(planeFieldLegend(language,electric),"Electric field magnitude · V/m");
    const heat=compatiblePlaneField(`heat_plane_${shape}_2d`,electric);
    assert.equal(heat,"average_temperature");
    assert.equal(planeFieldLegend(language,heat),"|Average temperature| · K");
    const thermal=compatiblePlaneField(`thermal_plane_${shape}_2d`,heat);
    assert.equal(thermal,"average_temperature_delta");
    assert.equal(compatiblePlaneField(`plane_${shape}_2d`,thermal),"von_mises");
    assert.equal(compatiblePlaneField(`thermal_plane_${shape}_2d`,"principal_stress_1"),"principal_stress_1");
  }
});

test("2D: the electric field selector, peak and fill use one scalar including sub-nano values",()=>{
  const fields=prioritizedPlaneFields("electrostatic_plane_quad_2d","full");
  assert.equal(fields.length,9);
  for (const field of fields) {
    const cells=[{von_mises:1,[field]:-8e-12},{von_mises:20,[field]:2e-12}];
    const max=planeFieldMax(cells,field);
    assert.equal(max,8e-12);
    const colors=cells.map(c=>planeStressFill(planeResultFieldValue(c,field),max));
    assert.notEqual(colors[0],colors[1]);
    assert.equal(colors[0],planeStressFill(10,10));
  }
  assert.equal(planeResultFieldValue({mechanical_strain_x:-3,mechanical_strain_y:1},"mechanical_strain"),3);
});

test("2D: large field ranges do not spread an argument per element on the call stack",()=>{
  const elements:PlaneElement[]=Array(200000).fill({von_mises:1});
  elements[elements.length-1]={von_mises:5} as PlaneElement;
  assert.equal(planeFieldMax(elements,"von_mises"),5);
});

test("2D: heat node readout shows the measured temperature, thermal elements never invent heat flux",()=>{
  const heat=buildPlaneNodeReadout("heat_plane_quad_2d",{temperature:40,heat_load:25,x:0,y:0} as PlaneNode).lines.join(" ");
  assert.match(heat,/40.000 K/);
  assert.doesNotMatch(heat,/ux|uy/);
  const solid=buildPlaneElementReadout("thermal_plane_triangle_2d",
    {average_temperature_delta:12,von_mises:23} as PlaneElement).lines.join(" ");
  assert.match(solid,/23.000 Pa/);
  assert.match(solid,/12.000 K/);
  assert.doesNotMatch(solid,/flux|grad|W\/m/);
});
