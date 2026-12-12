# Run the saved cases of the active truss or frame. Leave the working loads intact.
snapshot = await ky.invoke("state/listLoadCases")
cases = snapshot["cases"]
assert cases and not any(case["missing"] for case in cases), "Repair or save load cases first"
response = await ky.invoke("state/compareLoadCases", {"token": snapshot["token"]})
report = response["progress"]
assert report["status"] == "completed", report["status"]
assert [row["name"] for row in report["rows"]] == [case["name"] for case in cases]
for row in report["rows"]:
    ky.log(row["name"], row["jobId"], row["displacement"], "m", row["stress"], "Pa")
ky.log("verified-load-cases:", len(report["rows"]))
