# No project load declarations are required or changed by the reference.
args = {"side": "x_max"}
before = (await ky.invoke("model/inspectSolidFace", args))["solid"]
report = (await ky.invoke("model/checkSolidMeshes", {
    **args, "faceToken": before["faceToken"], "reference": "uniaxial_poisson",
}))["check"]
assert report["reference"] == "uniaxial_poisson" and report["status"] == "verified", report
assert [r["nodes"] for r in report["rows"]] == [8, 27, 125]
expected_nm = [10, -1.5, -0.75]
for row in report["rows"]:
    assert row["axial"]["passed"] and row["axial"]["contraction"]["poissonRatio"] == 0.30
    assert all(abs(v * 1e9 - expected) <= abs(expected) * 1e-8
               for v, expected in zip(row["probe"]["u"], expected_nm))
assert (await ky.invoke("model/inspectSolidFace", args))["solid"] == before
ky.log("verified-solid-poisson:", [r["probe"]["u"] for r in report["rows"]])
