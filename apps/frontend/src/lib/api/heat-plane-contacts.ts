export type HeatPlaneContactInput = {
  id: string;
  side_a: [number, number];
  side_b: [number, number];
  thermal_resistance_m2_k_w: number;
};

function edge(value: unknown, count: number, field: string): [number, number] {
  if (!Array.isArray(value) || value.length !== 2 || value[0] === value[1] ||
      !value.every(index => Number.isSafeInteger(index) && index >= 0 && index < count)) {
    throw new Error(field + " must reference two distinct model nodes");
  }
  return [value[0], value[1]];
}

// This is part of the physical model, not an editor annotation. Both the
// persistent and wire representations use zero-based indices into the same mesh.
export function heatPlaneContacts(raw: unknown, nodeCount: number): { contact_interfaces?: HeatPlaneContactInput[] } {
  if (raw === undefined) return {};
  if (!Array.isArray(raw)) throw new Error("contact_interfaces must be an array");
  const ids = new Set<string>();
  const contact_interfaces = raw.map((item, index) => {
    const field = `contact_interfaces[${index}]`;
    const id = item?.id;
    if (typeof id !== "string" || !id.trim() || ids.has(id)) {
      throw new Error(field + ".id must be a unique non-empty string");
    }
    ids.add(id);
    const resistance = item.thermal_resistance_m2_k_w;
    if (!Number.isFinite(resistance) || resistance <= 0) {
      throw new Error(field + ".thermal_resistance_m2_k_w must be a finite positive number");
    }
    return {
      id,
      side_a: edge(item.side_a, nodeCount, field + ".side_a"),
      side_b: edge(item.side_b, nodeCount, field + ".side_b"),
      thermal_resistance_m2_k_w: resistance,
    };
  });
  return { contact_interfaces };
}
