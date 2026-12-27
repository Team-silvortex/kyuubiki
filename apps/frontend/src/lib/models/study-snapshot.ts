import type { AxialBarJobInput } from "../api/fem-1d";
import type { AxialFormState, StudyModelInputs } from "./modeler-types";

function toAxialInput(form: AxialFormState): AxialBarJobInput {
  return {
    length: form.length,
    area: form.area,
    elements: form.elements,
    tip_force: form.tipForce,
    youngs_modulus_gpa: form.youngsModulusGpa,
  };
}

// Select exactly one editor model, without reading the others. The study tag
// narrows its input in the solver; the slot identifies its project file field.
export function selectStudyModel(source: StudyModelInputs) {
  const kind = source.studyKind;
  switch (kind) {
    case "axial_bar_1d": return { kind, slot: "axial", model: toAxialInput(source.axialForm) } as const;
    case "heat_bar_1d": return { kind, slot: "heatBar", model: source.heatBarModel } as const;
    case "thermal_bar_1d": return { kind, slot: "thermalBar", model: source.thermalBarModel } as const;
    case "thermal_beam_1d": return { kind, slot: "thermalBeam", model: source.thermalBeamModel } as const;
    case "thermal_frame_2d": return { kind, slot: "thermalFrame", model: source.thermalFrameModel } as const;
    case "thermal_truss_2d": return { kind, slot: "thermalTruss", model: source.thermalTrussModel } as const;
    case "thermal_truss_3d": return { kind, slot: "thermalTruss3d", model: source.thermalTruss3dModel } as const;
    case "truss_2d": return { kind, slot: "truss", model: source.trussModel } as const;
    case "truss_3d": return { kind, slot: "truss3d", model: source.truss3dModel } as const;
    case "frame_2d": return { kind, slot: "frame", model: source.frameModel } as const;
    case "beam_1d": return { kind, slot: "beam", model: source.beamModel } as const;
    case "torsion_1d": return { kind, slot: "torsion", model: source.torsionModel } as const;
    case "spring_1d": return { kind, slot: "spring", model: source.springModel } as const;
    case "spring_2d": return { kind, slot: "spring2d", model: source.spring2dModel } as const;
    case "spring_3d": return { kind, slot: "spring3d", model: source.spring3dModel } as const;
    case "heat_plane_triangle_2d":
    case "heat_plane_quad_2d":
      return { kind, slot: "plane", model: source.heatPlaneModel } as const;
    case "plane_triangle_2d":
    case "plane_quad_2d":
    case "thermal_plane_triangle_2d":
    case "thermal_plane_quad_2d":
    case "electrostatic_plane_triangle_2d":
    case "electrostatic_plane_quad_2d":
      return { kind, slot: "plane", model: source.planeModel } as const;
  }
  throw new Error("Unsupported study: " + (kind satisfies never));
}
