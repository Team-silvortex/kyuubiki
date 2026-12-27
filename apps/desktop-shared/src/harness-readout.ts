// Shared by the live editor and the Hub report. Limits are checked on the
// original measurements, never on these rounded display strings.
const titles:Record<string,[string,string]>={
  end_rotation:["Free-end rotation","自由端转角"],
  max_displacement:["Peak displacement","最大位移"], max_stress:["Peak stress","最大应力"],
  max_axial_force:["Peak axial force","最大轴力"],max_force:["Peak force","最大力"],
  max_rotation:["Peak rotation","最大转角"],max_moment:["Peak moment","最大弯矩"],
  max_heat_flux:["Peak heat flux","最大热流密度"],max_temperature:["Peak temperature","最高温度"],
  max_torque:["Peak torque","最大扭矩"],max_temperature_gradient:["Peak gradient","最大温度梯度"],
};
const conversions:Record<string,[number,string]>={m:[1000,"mm"],Pa:[1e-6,"MPa"],rad:[1000,"mrad"]};

export function metricName(key:string,language:string) {
  return titles[key]?.[Number(language.startsWith("zh"))]??key;
}

export function metricLabel(key:string,unit:string,value:number,language:string):[string,string] {
  const [scale,display]=conversions[unit]??[1,unit];
  const converted=value*scale;
  const name=metricName(key,language);
  if (!Number.isFinite(converted) || (converted===0 && value!==0)) return [name,value+" "+unit];
  return [name,Number(converted.toPrecision(7))+" "+display];
}
