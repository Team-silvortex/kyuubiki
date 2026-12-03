export const solidSides = ["x_min", "x_max", "y_min", "y_max", "z_min", "z_max"] as const;
export type SolidSide = typeof solidSides[number];
export type FaceVector = [number, number, number];
export type FaceDeclaration = {side: SolidSide; total_force_n: FaceVector} | {side: SolidSide; pressure_pa: number};
export const solidBox = "solid-tetra-box-2x1x0.5-321/v1" as const;
const schema = "kyuubiki.solid-face-case/v1" as const;
export type SolidClamp = `clamp_${SolidSide}`;
export type ProjectSolidSupport = "three_points" | SolidClamp;
export function clampForSide(side: SolidSide): SolidClamp { return `clamp_${side}`; }
export function clampBoundary(clamp: SolidClamp) {
  const side = solidSide(clamp.slice(6));
  const axis = side[0] as "x" | "y" | "z";
  // Dimensions belong to this versioned reference box, not to arbitrary solid meshes.
  const lengths = {x:2, y:1, z:0.5};
  return {side, axis, coordinate:side.endsWith("_min") ? 0 : lengths[axis],
    areaM2:lengths.x * lengths.y * lengths.z / lengths[axis]};
}
export function projectSolidSupport(v: unknown): ProjectSolidSupport {
  if (v === "three_points") return v;
  for (const side of solidSides) if (v === clampForSide(side)) return clampForSide(side);
  throw new Error("solid_face_case: unsupported project support");
}
export type SolidFaceCase = {schema_version: typeof schema; seed: typeof solidBox; faces: FaceDeclaration[]; support?: ProjectSolidSupport};

function exact(v: unknown, keys: string[]): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length === keys.length &&
    keys.every(k => Object.hasOwn(v,k));
}
export function solidSide(v: unknown): SolidSide {
  if (!solidSides.includes(v as SolidSide)) throw new Error("solid_face_case: invalid face selector");
  return v as SolidSide;
}
export function faceVector(v: unknown): FaceVector {
  if (!Array.isArray(v) || v.length !== 3 || ![v[0],v[1],v[2]].every(Number.isFinite))
    throw new Error("solid_face_case: expected three finite force components in N");
  return [v[0],v[1],v[2]];
}
export function facePressure(v:unknown):number {
  if (typeof v!=="number" || !Number.isFinite(v)) throw new Error("solid_face_case: expected finite pressure in Pa");
  return v;
}
// The model editor knows this reference box; the native bridge integrates the actual mesh facets.
export function boxFaceResultant(face:FaceDeclaration):FaceVector {
  if ("total_force_n" in face) return face.total_force_n;
  const {axis,areaM2}=clampBoundary(clampForSide(face.side));
  const component=facePressure(face.pressure_pa)*areaM2*(face.side.endsWith("_min")?1:-1);
  if (!Number.isFinite(component) || (component===0 && face.pressure_pa!==0))
    throw new Error("solid_face_case: unrepresentable reference box pressure resultant");
  const result:FaceVector=[0,0,0];
  result["xyz".indexOf(axis)]=component===0?0:component;
  return result;
}
export function faceCase(faces: FaceDeclaration[], support: ProjectSolidSupport = "three_points"): SolidFaceCase {
  return {schema_version:schema, seed:solidBox, faces, ...(support !== "three_points" && {support})};
}
export function parseSolidFaceCase(raw: unknown): SolidFaceCase {
  if ((!exact(raw, ["schema_version","seed","faces"]) && !exact(raw, ["schema_version","seed","faces","support"])) || raw.schema_version !== schema || raw.seed !== solidBox ||
    !Array.isArray(raw.faces) || raw.faces.length > 6) throw new Error("solid_face_case: unsupported case or seed");
  const seen = new Set<SolidSide>();
  return faceCase(raw.faces.map(f => {
    if (!exact(f,["side","total_force_n"]) && !exact(f,["side","pressure_pa"])) throw new Error("solid_face_case: invalid face declaration");
    const side = solidSide(f.side);
    if (seen.has(side)) throw new Error("solid_face_case: duplicate face " + side);
    seen.add(side);
    if (Object.hasOwn(f,"pressure_pa")) {
      const face={side,pressure_pa:facePressure(f.pressure_pa)};
      boxFaceResultant(face);
      return face;
    }
    return {side, total_force_n:faceVector(f.total_force_n)};
  }), Object.hasOwn(raw,"support") ? projectSolidSupport(raw.support) : "three_points");
}
