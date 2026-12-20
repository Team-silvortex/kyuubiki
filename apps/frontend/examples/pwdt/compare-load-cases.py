# Run the saved cases of the active beam, truss or frame. Leave the working loads intact.
snapshot = await ky.invoke("state/listLoadCases")
cases = snapshot["cases"]
assert cases and not any(case["missing"] for case in cases), "Repair or save load cases first"
response = await ky.invoke("state/compareLoadCases", {"token": snapshot["token"]})
report = response["progress"]
assert report["status"] == "completed", report["status"]
assert [row["name"] for row in report["rows"]] == [case["name"] for case in cases]
for row in report["rows"]:
    ky.log(row["name"], row["jobId"], row.get("workerId", "-"), row["displacement"], "m", row["stress"], "Pa")

# Show the largest stress among cases with complete fields. No additional solve.
available = [row for row in report["rows"] if row["previewable"]]
if available:
    peak = max(available, key=lambda row: row["stress"])
    view = {"token": snapshot["token"], "name": peak["name"], "field": "stress"}
    if len(available) > 1:
        other = next(row for row in available if row["jobId"] != peak["jobId"])
        view.update(compareWith=other["name"], mode="difference")
        response = await ky.invoke("state/previewLoadCase", view)
        delta = response["preview"]["comparison"]["delta"]
        ky.log("B - A:", other["name"], "-", peak["name"])
        ky.log("Max |du| (m):", delta["displacement"], "node:", delta["node"] or "-")
        ky.log("Signed stress change at max |change| (Pa):", delta["stress"], "member:", delta["member"] or "-")
        view["mode"] = "split"
    await ky.invoke("state/previewLoadCase", view)
    current = await ky.invoke("state/listLoadCases")
    preview = current["progress"]["preview"]
    assert preview["jobId"] == peak["jobId"] and preview["field"] == "stress"
    if len(available) > 1:
        assert preview["comparison"]["jobId"] == other["jobId"] and preview["comparison"]["mode"] == "split"
    ky.log("Stress preview:", preview["name"])
    # Return to editing with: await ky.invoke("state/previewLoadCase", {"name": None})
ky.log("verified-load-cases:", len(report["rows"]))
