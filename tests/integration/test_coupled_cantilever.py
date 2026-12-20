"""Independent compact regressions for the stepped beam study. No API or network."""
from hashlib import sha256
import importlib.util
import itertools
import json
from pathlib import Path
import sys
import tempfile
import unittest

SCRIPTS = Path(__file__).resolve().parents[2] / "scripts"
spec = importlib.util.spec_from_file_location("verify_coupled", SCRIPTS / "verify-coupled-cantilever.py")
study = importlib.util.module_from_spec(spec)
sys.path.insert(0, str(SCRIPTS))
try:
    spec.loader.exec_module(study)
    from lib.coupled_cantilever import GRADES, Section, beta_l, envelope, hz, reference
    from lib.coupled_cantilever_grid import MODES, REDUCED, pass_mask
    from lib.coupled_cantilever_modes import first_mode
    from lib import coupled_cantilever_solid as solid
    from lib import coupled_cantilever_axes as axes
finally:
    sys.path.pop(0)


class CoupledStudy(unittest.TestCase):
    def test_uniform_and_critical_frequency(self):
        self.assertAlmostEqual(beta_l(14500, 14500), 1.875104068711961, places=12)
        args = (19975, 18275, 4725, 190e9, 7800)
        self.assertAlmostEqual(first_mode(128, *args), 97.99643370178, places=9)
        self.assertLess(first_mode(256, *args), 98)
        self.assertGreater(first_mode(512, *args), 98)
        self.assertGreater(hz(args[0], args[1], .004725, args[3], args[4]), 98)

    def test_reduced_extrema_match_full_factorial(self):
        for s in (Section("A", 17500, 6750, 5000), Section("B", 20000, 18250, 4750)):
            g, root, tip, h = s
            e, de, rho, k, alpha = GRADES[g]
            rows = [reference(root+25*a, tip+25*b, h+25*c, e*(1+d*de), rho, k*(1+f*.1),
                              alpha, 3*(1+q*.1)) for a, b, c, d, f, q in
                    itertools.product((-1, 1), repeat=6)]
            w = envelope(s)
            for key, field, factor in (("mass_g", "modal.total_mass", 1000),
                                       ("stress", "bend.max_stress", 1e-6),
                                       ("delta_T", "heat.max_temperature", 1),
                                       ("deflection", "bend.max_displacement", 1000),
                                       ("frequency", "modal.min_frequency_hz", 1)):
                extreme = min if key == "frequency" else max
                self.assertAlmostEqual(w[key], factor*extreme(r[field] for r in rows), places=10)

    def test_exact_limit_is_not_a_floating_point_epsilon(self):
        s = Section("B", 21500, 7500, 4000)
        self.assertEqual(envelope(s, False)["stress"], 15.0)
        row = {"corner_pass": False, "measurements_sha256": "a"*64,
               "pass_bits": ["1ffffffffffffffff"]*2+["0aaaaaaaaaaaaaaaa"],
               "frequencies_hz": [hz(21500+25*a, 7500+25*b, (4000+25*c)*1e-6,
                                     200e9*(1+d*.05), 7800) for a, b, c, d in MODES]}
        with self.assertRaisesRegex(ValueError, "stress probe"):
            pass_mask(row, s, 128, {})
        probe = {(s.label(), 3): False}
        _, report = pass_mask(row, s, 128, probe)
        self.assertEqual(report["stress_only_rejections"], 1)
        row["pass_bits"][1] = "1fffffffffffffffe"
        with self.assertRaisesRegex(ValueError, "case bits"):
            pass_mask(row, s, 128, probe)

    def test_challenge_is_not_combined_by_default(self):
        with tempfile.TemporaryDirectory() as root:
            p = Path(root) / "change.json"
            p.write_text('{"force_extra_bp":50,"flux_extra_bp":600}')
            self.assertEqual(study.challenge_scales(p), [(1.005, 1.), (1., 1.06)])
            self.assertEqual(study.challenge_scales(p, True), [(1.005, 1.06)])
            p.write_text('{"force_extra_bp":51,"flux_extra_bp":600}')
            with self.assertRaisesRegex(ValueError, "unapproved"):
                study.challenge_scales(p)

    def test_corrupt_and_missing_evidence_fail_closed(self):
        with tempfile.TemporaryDirectory() as root:
            directory = Path(root)
            with self.assertRaisesRegex(ValueError, "incomplete"):
                study.inspect_shards([directory])
            part = {"schema_version": REDUCED, "parts": 64, "index": 1, "elements": 128,
                    "width_signs": ["--", "-+", "+-", "++"], "sdk_version": "test",
                    "rows": [{}], "rows_sha256": sha256(b"[]").hexdigest()}
            (directory / "part-001.json").write_text(json.dumps(part, separators=(",", ":")))
            with self.assertRaisesRegex(ValueError, "digest mismatch"):
                study.inspect_shards([directory])

    def test_joint_shortlist_includes_all_ties_and_reserve(self):
        with tempfile.TemporaryDirectory() as root:
            p = Path(root) / "change.json"
            p.write_text('{"force_extra_bp":50,"flux_extra_bp":600}')
            _, summary = study.challenge_screen(p, True)
            tiers = summary["solid_tiers"]
            self.assertEqual(list(map(len, tiers)), [6, 9, 11])
            self.assertEqual(len({Section(**s) for group in tiers for s in group}), 26)
            self.assertEqual([envelope(Section(**g[0]))["mass_g"] for g in tiers],
                             [32.969025, 33.3082125, 33.6474])

    def test_grid_regression(self):
        _, summary = study.screen()
        self.assertEqual((summary["grid"], summary["nominal"], summary["robust"]), (27010, 14642, 11111))
        winners = [r for r in summary["choices"] if "minimum mass" in r["why"]]
        self.assertEqual(len(winners), 6)
        self.assertTrue(all(r["mass_g"] == 32.6298375 for r in winners))


class SolidProjection(unittest.TestCase):
    section = Section("A", 17500, 7000, 5000)

    def row(self, alpha, offsets):
        s = self.section
        a, b, h = [x+d for x,d in zip(s[1:], offsets)]
        beam = reference(a, b, h, 66.93e9, 2700, 160, 0., 3.3)["bend.max_displacement"]*1.e6
        mean = beam+2
        return {
            "section": s._asdict(), "offsets_um": list(offsets), "tet10": 6912,
            "nodes": (97*17+96*9)*5, "net_force_n": [0]*3, "net_moment_nm": [0]*3,
            "tip_force_n": .825, "input_sha256": sha256(str((alpha, offsets)).encode()).hexdigest(),
            "beam_um": beam, "tip_mean_um": mean, "tip_center_um": mean, "tip_peak_z_um": mean,
            "difference_um": 2, "energy_j": .825*mean*.5e-6, "work_error": 0,
            "thermal_free_um": 23e-6*33000/144*20000, "thermal_volume_um": 107,
            "thermal_mean_um": 107, "thermal_uniform_um": 0, "thermal_work_gap_um": 0,
            "volume_m3": (a+b)*h*1e-13/4,
        }

    def test_thermoelastic_and_geometry_checks(self):
        row = self.row(.27, solid.LOWER)
        solid.validate(row, 96, 2, True)
        solid.check_projection(self.section, row, True, solid.READOUT)
        for k, v in (("volume_m3", 0), ("thermal_work_gap_um", .01), ("thermal_uniform_um", .1),
                     ("thermal_volume_um", 109), ("offsets_um", [25,25,25])):
            with self.subTest(k=k), self.assertRaises(ValueError):
                solid.check_projection(self.section, {**row, k: v}, True, solid.READOUT)
        for k, v in (("energy_j", .5), ("net_force_n", [1]*3), ("offsets_um", [25,25,25]),
                     ("beam_um", 1), ("tet10", 6900), ("tip_peak_z_um", float("inf"))):
            with self.subTest(k=k), self.assertRaises(ValueError):
                solid.validate({**row, k: v}, 96, 2, True)

    def axis_records(self, directory, meshes=axes.MESHES):
        paths = []
        for name, (n, w, d) in meshes.items():
            row = self.row(name, solid.LOWER)
            row["nodes"] = ((n+1)*(8*w+1)+n*(4*w+1))*(2*d+1)
            row["tet10"] = 18*n*w*d
            doc = {"solver_build": {"os": "test", "arch": "model", "executable_sha256": "a"*64},
                   "schema_version": "kyuubiki.two-zone-tet10/v1", "mechanical_only": True,
                   "thermal_readout": solid.READOUT, "quarter": True, "geometry_sweep": False,
                   "nx": n, "depth_divisions": d, "width_factor": w, "shoulder": True,
                   "graded": True, "poisson": .27, "rows": [row]}
            p = Path(directory) / (name + ".json")
            p.write_text(json.dumps(doc))
            paths.append(p)
        return paths

    def test_joint_directional_peak_and_geometry_replay_can_override_last_mesh(self):
        tiers = [[self.section._asdict()]]
        scales = [(1.005, 1.06)]
        with tempfile.TemporaryDirectory() as root:
            paths = self.axis_records(root, axes.JOINT_MESHES)
            with self.assertRaisesRegex(ValueError, "incomplete"):
                axes.inspect_axes(paths[:-1], tiers, scales, joint=True)
            with self.assertRaisesRegex(ValueError, "wrong directional"):
                axes.inspect_axes(paths, tiers, scales)
            p = Path(root)/"width96.json"
            changed = json.loads(p.read_bytes())
            for k in ("thermal_mean_um", "thermal_volume_um"):
                changed["rows"][0][k] += 2
            p.write_text(json.dumps(changed))
            base = axes.inspect_axes(paths, tiers, scales, joint=True)
            d = base["decisions"][0]
            self.assertEqual(d["governing"], "width96")
            self.assertAlmostEqual(d["margin_um"], 1000-d["combined_mean_um"]["width96"])
            self.assertAlmostEqual(d["interaction64_um"], 0.)
            self.assertGreater(d["margin_um"], 0.)
            doc = json.loads((Path(root)/"joint64.json").read_bytes())
            ref = doc["rows"][0]
            corners = []
            for nu in solid.POISSON:
                rows = []
                for offsets in sorted(solid.OFFSETS):
                    row = self.row("joint64" if nu == .27 else nu, offsets)
                    row.update(nodes=ref["nodes"], tet10=ref["tet10"])
                    if nu == .30 and offsets == (0, 0, 0):
                        for k in ("thermal_mean_um", "thermal_volume_um"):
                            row[k] += 100
                    rows.append(row)
                p = Path(root)/f"sweep-{nu}.json"
                p.write_text(json.dumps(dict(doc, geometry_sweep=True, poisson=nu, rows=rows)))
                corners.append(p)
            def inspect():
                return axes.inspect_axes(paths, tiers, scales, joint=True, corners=corners)
            full = inspect()
            self.assertEqual((full["solves"], full["corner_solves"], full["overlap"]), (11, 27, 1))
            self.assertEqual(full["distinct_inputs"], 37)
            worst = full["decisions"][0]
            self.assertEqual(worst["status"], "over")
            self.assertEqual(worst["governing"], "joint64_corners")
            self.assertEqual(worst["corners"]["poisson"], .30)
            self.assertEqual(worst["corners"]["offsets_um"], (0, 0, 0))
            self.assertAlmostEqual(worst["margin_um"], 1000-worst["corners"]["peak_mean_um"])
            other = corners[1].read_text()
            invalid = json.loads(other)
            invalid["rows"][1]["input_sha256"] = changed["rows"][0]["input_sha256"]
            corners[1].write_text(json.dumps(invalid))
            with self.assertRaisesRegex(ValueError, "unexpected corner input overlap"):
                inspect()
            corners[1].write_text(other)
            doc = json.loads(corners[0].read_bytes())
            doc["rows"][0]["input_sha256"] = "f"*64
            corners[0].write_text(json.dumps(doc))
            with self.assertRaisesRegex(ValueError, "replay mismatch"):
                inspect()

    def test_directional_repeat_requires_another_platform_and_identical_complete_rows(self):
        with tempfile.TemporaryDirectory() as root:
            paths = self.axis_records(root)
            primary, builds = axes.read_axes(paths)
            with self.assertRaisesRegex(ValueError, "distinct platforms"):
                axes.compare_repeat(primary, builds, paths)
            for p in paths:
                doc = json.loads(p.read_bytes())
                doc["solver_build"].update(arch="other", executable_sha256="b"*64)
                doc.update(agent="repeat", seconds=123)
                p.write_text(json.dumps(doc))
            repeat = axes.compare_repeat(primary, builds, paths[::-1])
            self.assertEqual(repeat["identical_rows"], 7)
            self.assertEqual(repeat["sections"], [self.section.label()])
            with self.assertRaisesRegex(ValueError, "incomplete"):
                axes.compare_repeat(primary, builds, paths[:-1])
            p = Path(root)/"depth64.json"
            doc = json.loads(p.read_bytes())
            for change in ({"input_sha256": "c"*64}, {"thermal_uniform_um": -0.0}):
                doc["rows"][0] = primary[self.section]["depth64"] | change
                p.write_text(json.dumps(doc))
                with self.assertRaisesRegex(ValueError, "mismatch.*depth64"):
                    axes.compare_repeat(primary, builds, paths)

    def test_axis_evidence_does_not_infer_transverse_direction_from_element_count(self):
        with tempfile.TemporaryDirectory() as root:
            paths = self.axis_records(root)
            report = axes.inspect_axes(paths, [[self.section._asdict()]], [(1.005, 1.06)])
            self.assertEqual(report["solves"], 7)
            self.assertEqual(set(report["decisions"][0]["delta_um"].values()), {0})
            tip_m = self.row("base32", solid.LOWER)["tip_mean_um"] * 1e-6 * 1.005
            expected_energy = .5 * (3.3 * 1.005) * tip_m
            energy = report["decisions"][0]["mechanical_full_energy_j"]
            self.assertEqual(set(energy), set(axes.MESHES))
            for value in energy.values():
                self.assertAlmostEqual(value, expected_energy, places=14)
            for subset in (paths[:-1], paths*2):
                with self.assertRaises(ValueError):
                    axes.read_axes(subset)
            p = Path(root)/"width64.json"
            doc = json.loads(p.read_bytes())
            with self.assertRaisesRegex(ValueError, "width refinement"):
                solid.evidence(doc, {}, False)
            for change in ({"width_factor": 2, "depth_divisions": 3}, {"quarter": False},
                           {"width_factor": 3.0}, {"geometry_sweep": True}, {"poisson": .33}):
                p.write_text(json.dumps({**doc, **change}))
                with self.subTest(change=change), self.assertRaises(ValueError):
                    axes.read_axes(paths)

    def test_axis_comparison_checks_solver_and_input_identity(self):
        with tempfile.TemporaryDirectory() as root:
            paths = self.axis_records(root)
            p, other = paths[:2]
            doc = json.loads(p.read_bytes())
            mixed = {**doc["solver_build"], "executable_sha256": "b"*64}
            p.write_text(json.dumps({**doc, "solver_build": mixed}))
            with self.assertRaisesRegex(ValueError, "solver build"):
                axes.read_axes(paths)
            doc["rows"][0]["input_sha256"] = json.loads(other.read_bytes())["rows"][0]["input_sha256"]
            p.write_text(json.dumps(doc))
            with self.assertRaisesRegex(ValueError, "duplicate"):
                axes.read_axes(paths)

    def test_query_all_geometries_not_just_the_expected_corner(self):
        baseline = {self.section: {"shoulder_low": self.row(.27, solid.LOWER),
                                   "shoulder_high": self.row(.33, solid.LOWER)}}
        with tempfile.TemporaryDirectory() as root:
            paths = []
            for nu in solid.POISSON:
                doc = {"solver_build": {"os":"test", "arch":"model", "executable_sha256":"0"*64},
                       "schema_version":"kyuubiki.two-zone-tet10/v1", "mechanical_only":True,
                       "thermal_readout":solid.READOUT, "quarter":True, "geometry_sweep":True,
                       "nx":96, "depth_divisions":2, "shoulder":True, "graded":True,
                       "poisson":nu, "rows":[self.row(nu, t) for t in sorted(solid.OFFSETS)]}
                path = Path(root) / (str(nu)+".json")
                path.write_text(json.dumps(doc))
                paths.append(path)
            rows = solid.sweep_rows(paths, baseline, {})[self.section]
            self.assertTrue(solid.worst_case(rows, 1.005, 1.06)["lower_geometry_always_worst"])
            rows[.30, (0, 0, 0)]["thermal_mean_um"] += 200
            self.assertEqual(solid.worst_case(rows, 1.005, 1.06)["offsets_um"], (0, 0, 0))
            with self.assertRaisesRegex(ValueError, "incomplete"):
                solid.sweep_rows(paths[1:], baseline, {})
            with self.assertRaisesRegex(ValueError, "duplicate"):
                solid.sweep_rows(paths+paths[:1], baseline, {})
            baseline[self.section]["shoulder_low"]["energy_j"] *= 1.01
            with self.assertRaisesRegex(ValueError, "replay"):
                solid.sweep_rows(paths, baseline, {})
            doc["shoulder"] = False
            paths[-1].write_text(json.dumps(doc))
            with self.assertRaisesRegex(ValueError, "wrong corner series"):
                solid.sweep_rows(paths[-1:], baseline, {})


if __name__ == "__main__":
    unittest.main()
