# The operator graph uses separate reference inputs; even an unloaded project may run this.
args = {"side": "x_max"}
before = (await ky.invoke("model/inspectSolidFace", args))["solid"]
reference = (await ky.invoke("model/checkSolidMeshes", {
    **args, "faceToken": before["faceToken"], "reference": "uniaxial_tension",
}))["check"]
assert reference["reference"] == "uniaxial_tension" and reference["status"] == "verified", reference
assert [r["elements"] for r in reference["rows"]] == [6, 48, 384]
assert all(r["axial"]["passed"] for r in reference["rows"])
assert (await ky.invoke("model/inspectSolidFace", args))["solid"] == before
ky.log("verified-solid-axial:", [(r["nodes"], r["axial"]) for r in reference["rows"]])
