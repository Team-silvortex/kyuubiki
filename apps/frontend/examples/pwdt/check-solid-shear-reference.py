# Run the reference independently of the project's own face loads.
args = {"side": "x_max"}
before = (await ky.invoke("model/inspectSolidFace", args))["solid"]
report = (await ky.invoke("model/checkSolidMeshes", {
    **args, "faceToken": before["faceToken"], "reference": "pure_shear_xy",
}))["check"]
assert report["reference"] == "pure_shear_xy" and report["status"] == "verified", report
assert [row["nodes"] for row in report["rows"]] == [8, 27, 125]
for row in report["rows"]:
    shear = row["shear"]
    assert shear["passed"] and max(abs(shear[k] - 2.6e-8) for k in ("minGamma", "maxGamma")) < 2.6e-16
    ux, uy, uz = row["probe"]["u"]
    assert max(abs(ux - 13e-9), abs(uy), abs(uz)) < 2.6e-16
assert (await ky.invoke("model/inspectSolidFace", args))["solid"] == before
ky.log("verified-solid-shear:", [row["probe"]["u"] for row in report["rows"]])
