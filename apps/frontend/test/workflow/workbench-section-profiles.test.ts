import assert from "node:assert/strict";
import test from "node:test";
import { applySectionProfile, calculateSection, type SectionProfile } from "../../src/lib/workbench/section-profiles.ts";

function near(actual: number, expected: number) {
  assert.ok(Math.abs(actual - expected) <= Math.abs(expected) * 1e-12, `${actual} != ${expected}`);
}

test("rectangle: millimetres to SI, including both bending orientations", () => {
  const rectangle = { shape: "rectangle", width: 50, height: 100, rotated: false } as const;
  const along = calculateSection(rectangle)!;
  near(along.area, 0.005);
  near(along.moment_of_inertia, 1e-4 / 24);
  near(along.section_modulus, 1e-3 / 12);
  near(along.section_depth, 0.1);
  const across = calculateSection({ ...rectangle, rotated: true })!;
  assert.equal(across.area, along.area);
  near(across.moment_of_inertia, along.moment_of_inertia / 4);
  near(across.section_modulus, along.section_modulus / 2);
  near(across.section_depth, 0.05);
});

test("symmetric I: check flange assembly against a rectangle minus two cutouts", () => {
  const shape = { shape: "i", width: 80, height: 160, web: 6, flange: 10, rotated: false } as const;
  const strong = calculateSection(shape)!;
  near(strong.area, (80 * 160 - 2 * 37 * 140) * 1e-6);
  near(strong.moment_of_inertia, (80 * 160 ** 3 - 74 * 140 ** 3) / 12 * 1e-12);
  near(strong.section_modulus, strong.moment_of_inertia / 0.08);
  const weak = calculateSection({ ...shape, rotated: true })!;
  assert.equal(weak.area, strong.area);
  const slot = 140 * 37 ** 3 / 12 + 37 * 140 * 21.5 ** 2;
  near(weak.moment_of_inertia, (160 * 80 ** 3 / 12 - 2 * slot) * 1e-12);
  near(weak.section_modulus, weak.moment_of_inertia / 0.04);
  assert.equal(weak.section_depth, 0.08);
});

test("round and annular sections agree with outer minus inner circles; very thin walls retain precision", () => {
  const outer = calculateSection({ shape: "round", diameter: 50 })!;
  const inner = calculateSection({ shape: "round", diameter: 40 })!;
  const tube = calculateSection({ shape: "tube", diameter: 50, wall: 5 })!;
  near(outer.area, Math.PI * 0.025 ** 2);
  near(outer.moment_of_inertia, Math.PI * 0.025 ** 4 / 4);
  near(tube.area, outer.area - inner.area);
  near(tube.moment_of_inertia, outer.moment_of_inertia - inner.moment_of_inertia);
  near(tube.section_modulus, tube.moment_of_inertia / 0.025);
  const thin = calculateSection({ shape: "tube", diameter: 1000, wall: 1e-12 })!;
  near(thin.area, Math.PI * 1e-15);
  near(thin.moment_of_inertia, Math.PI * 1e-15 / 8);
});

test("invalid geometry, overflow, underflow and unknown dimensions cannot change an element", () => {
  const model = { elements: [{ id: "T", area: 0.1 }] };
  const invalid: SectionProfile[] = [
    { shape: "tube", diameter: 20, wall: 10 },
    { shape: "tube", diameter: 20, wall: -1 },
    { shape: "rectangle", width: 10, height: 0, rotated: false },
    { shape: "i", width: 10, height: 20, web: 10, flange: 2, rotated: false },
    { shape: "i", width: 10, height: 20, web: 2, flange: 10, rotated: true },
    ...[NaN, Infinity, 0, -10, 1e100, 1e-100].map(diameter => ({ shape: "round" as const, diameter })),
  ];
  for (const profile of invalid) {
    assert.equal(calculateSection(profile), null);
    assert.equal(applySectionProfile(model, [0], "truss", profile), model);
  }
});

test("batch application rejects an entire stale selection and preserves unrelated properties and identities", () => {
  const model = { elements: ["A", "B", "C"].map(id => ({
    id, area: 1, material_id: "steel", thermal_expansion: 1e-5, temperature_gradient_y: 32,
    moment_of_inertia: 1, section_modulus: 1, section_depth: 1,
  })) };
  const profile = { shape: "round", diameter: 100 } as const;
  const edit = (indices: number[]) => applySectionProfile(model, indices, "thermalFrame", profile);
  assert.equal(edit([1, 3]), model);
  assert.equal(edit([2, -1]), model);
  assert.equal(edit([]), model);
  assert.equal(applySectionProfile({ elements: [{ id: "T", area: 10 }] }, [0], "beam", profile).elements[0].area, 10);
  const next = edit([2, 0]);
  assert.equal(next.elements[1], model.elements[1]);
  assert.equal(model.elements[2].section_depth, 1);
  assert.deepEqual(next.elements[2], { ...model.elements[2], ...calculateSection(profile) });
  assert.equal(applySectionProfile(next, [2, 0], "thermalFrame", profile), next);
});
