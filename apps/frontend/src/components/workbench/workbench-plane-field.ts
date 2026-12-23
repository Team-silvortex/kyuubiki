import type { WorkbenchCopy } from "./workbench-copy";
import type { PlaneElement } from "./workbench-viewport-core";
import type { PlaneResultField } from "./workbench-defaults";

const planeFieldLabels: Record<PlaneResultField, (t: WorkbenchCopy) => string> = {
  von_mises: (t) => t.planeViewVonMises,
  principal_stress_1: (t) => t.planeViewPrincipal1,
  max_in_plane_shear: (t) => t.planeViewMaxShear,
  average_potential: (t) => t.averagePotential,
  potential_gradient_x: (t) => `${t.potentialGradient} X`,
  potential_gradient_y: (t) => `${t.potentialGradient} Y`,
  electric_field_x: (t) => `${t.electricField} X`,
  electric_field_y: (t) => `${t.electricField} Y`,
  electric_field_magnitude: (t) => t.electricFieldMagnitude,
  electric_flux_density_x: (t) => `${t.electricFluxDensity} X`,
  electric_flux_density_y: (t) => `${t.electricFluxDensity} Y`,
  electric_flux_density_magnitude: (t) => t.electricFluxDensityMagnitude,
  average_temperature: (t) => t.averageTemperature,
  average_temperature_delta: (t) => t.temperatureDelta,
  temperature_gradient_x: (t) => t.temperatureGradientX,
  temperature_gradient_y: (t) => t.temperatureGradientY,
  heat_flux_x: (t) => t.heatFluxX,
  heat_flux_y: (t) => t.heatFluxY,
  heat_flux_magnitude: () => "|q|",
  thermal_strain: (t) => t.thermalStrain,
  mechanical_strain: (t) => t.mechanicalStrain,
};

const units: Record<PlaneResultField,string> = {
  von_mises:"Pa", principal_stress_1:"Pa", max_in_plane_shear:"Pa",
  average_potential:"V", potential_gradient_x:"V/m", potential_gradient_y:"V/m",
  electric_field_x:"V/m", electric_field_y:"V/m", electric_field_magnitude:"V/m",
  electric_flux_density_x:"C/m²", electric_flux_density_y:"C/m²", electric_flux_density_magnitude:"C/m²",
  average_temperature:"K", average_temperature_delta:"K",
  temperature_gradient_x:"K/m", temperature_gradient_y:"K/m",
  heat_flux_x:"W/m²", heat_flux_y:"W/m²", heat_flux_magnitude:"W/m²",
  thermal_strain:"", mechanical_strain:"",
};

export function planeFieldLabel(t: WorkbenchCopy, field:PlaneResultField) {
  return planeFieldLabels[field](t);
}

export function planeFieldLegend(t: WorkbenchCopy, field:PlaneResultField) {
  const label=planeFieldLabel(t,field);
  const magnitude=field.endsWith("_magnitude") || field==="von_mises" || field==="max_in_plane_shear";
  const title=magnitude ? label : "|"+label+"|";
  return units[field] ? title+" · "+units[field] : title;
}

// The viewport, range and hotspot ranking must use the same scalar.
export function planeResultFieldValue(element:Partial<PlaneElement>,field:PlaneResultField) {
  if (field==="mechanical_strain") {
    return Math.max(Math.abs(element.mechanical_strain_x ?? 0),Math.abs(element.mechanical_strain_y ?? 0));
  }
  return Math.abs(element[field] ?? 0);
}

export function planeFieldMax(elements:readonly Partial<PlaneElement>[],field:PlaneResultField) {
  let max=0;
  for (const element of elements) max=Math.max(max,planeResultFieldValue(element,field));
  return max;
}
