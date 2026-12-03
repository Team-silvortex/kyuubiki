import { rotationCoefficients } from "./axis-rotation";
import type { FaceDeclaration, FaceVector } from "./solid-face-case";

export function specimenRotation(value: unknown) {
  if (value === undefined) return;
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      Object.keys(value).length !== 2 || !("axis" in value) || !("angleDegrees" in value) ||
      (value.axis !== "x" && value.axis !== "y" && value.axis !== "z") ||
      typeof value.angleDegrees !== "number" || !Number.isFinite(value.angleDegrees))
    throw new Error("Expected rotation: {axis: x, y or z, angleDegrees: finite number}.");
  const { cosine, sine, degrees } = rotationCoefficients(value.angleDegrees);
  if (degrees === 0) return;
  const axis = "xyz".indexOf(value.axis), a = (axis + 1) % 3, b = (axis + 2) % 3;
  return (v: FaceVector): FaceVector => {
    const result: FaceVector = [...v];
    result[a] = cosine * v[a] - sine * v[b];
    result[b] = sine * v[a] + cosine * v[b];
    if (!result.every(Number.isFinite)) throw new Error("Unrepresentable rotated vector.");
    return result;
  };
}

export function rotatedReferenceFace(face: FaceDeclaration, rotate: (v: FaceVector) => FaceVector) {
  const normal: FaceVector = [0, 0, 0];
  normal["xyz".indexOf(face.side[0])] = face.side.endsWith("_min") ? -1 : 1;
  // The smallest spacing of this particular reference mesh is 0.125 m.
  const side = { outward_normal: rotate(normal), tolerance_m: 1e-10 };
  return "pressure_pa" in face ? { side, pressure_pa: face.pressure_pa }
    : { side, total_force_n: rotate(face.total_force_n) };
}
