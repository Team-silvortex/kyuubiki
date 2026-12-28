use super::{string_array, string_field};
use serde_json::Value;
use std::fmt::Write;

fn escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}

fn field(v: &Value, name: &str) -> String {
    escape(string_field(v, name).unwrap_or("-"))
}

fn items<'a>(v: &'a Value, name: &str) -> &'a [Value] {
    v[name].as_array().map(Vec::as_slice).unwrap_or_default()
}

fn caption(paradigm: &str) -> String {
    match paradigm {
        "product_surface" => "UI",
        "gui_automation" => "Auto",
        "runtime_api" => "API",
        "solver_execution" => "Solve",
        "workflow_composition" => "Flow",
        "validation" => "Test",
        "benchmark" => "Perf",
        "security" => "Sec",
        "persistence_provenance" => "Data",
        "deployment_update" => "Ship",
        "sdk_operator" => "Op SDK",
        "sdk_headless" => "Headless",
        other => return escape(other),
    }
    .into()
}

// Use the calibrated decision, never infer acceptance from structural coverage.
fn status(grade: &Value) -> (&'static str, &'static str, &'static str) {
    let missing_scope = !items(grade, "qualification_gaps").is_empty();
    match (
        grade["state"].as_str(),
        grade["gap_steps"].as_u64(),
        missing_scope,
    ) {
        (Some("target_met"), _, _) => ("met", "OK", "Target met"),
        (Some("below_target"), Some(0), true) => ("scope", "S", "Scenario gap"),
        (Some("below_target"), _, true) => ("both", "G+S", "Grade and scenario gap"),
        (Some("below_target"), _, false) => ("grade", "G", "Grade gap"),
        _ => ("other", "?", "Not assessed"),
    }
}

pub(super) fn render(report: &Value) -> String {
    let axes = &report["axes"];
    let modules = string_array(axes, "modules");
    let paradigms = string_array(axes, "paradigms");
    let cal = &report["evidence_grade_calibration"];
    let release = &report["release_readiness"];
    let queue = items(release, "planning_queue");
    let mut grid = String::from("<thead><tr><th scope=col>Module / paradigm</th>");
    let mut panels = String::new();
    let mut selected = String::new();
    let mut return_to_cell = String::new();
    for p in &paradigms {
        write!(
            grid,
            r#"<th scope=col title="{}">{}</th>"#,
            escape(p),
            caption(p)
        )
        .unwrap();
    }
    grid.push_str("<th scope=col>Met</th></tr></thead><tbody>");
    let mut first = true;
    for (row, m) in modules.iter().enumerate() {
        write!(grid, "<tr><th scope=row>{}</th>", escape(m)).unwrap();
        for (column, p) in paradigms.iter().enumerate() {
            let cell = &report["cells"][m][p];
            if cell["required"] != true {
                grid.push_str("<td class=optional aria-label=\"Not required\">&middot;</td>");
                continue;
            }
            let grade = &cell["evidence_grade"];
            let (class, symbol, description) = status(grade);
            let key = format!("{row}-{column}");
            let rank = queue.iter().position(|q| {
                q["module_id"].as_str() == Some(m.as_str())
                    && q["paradigm"].as_str() == Some(p.as_str())
            });
            let initial = rank == Some(0) || (queue.is_empty() && first);
            first = false;
            let label = format!("{} / {}: {description}", escape(m), escape(p));
            let focus = if initial { " initial" } else { "" };
            write!(grid, r##"<td><a class="{class}{focus}" id="cell-{key}" href="#item-{key}" title="{label}" aria-label="{label}">{symbol}</a></td>"##).unwrap();
            // Keep the same evidence open when navigating back to its cell without JavaScript.
            writeln!(selected, "body:has(#item-{key}:target) #cell-{key},").unwrap();
            writeln!(return_to_cell, "body:has(#cell-{key}:target) #item-{key},").unwrap();
            write!(
                panels,
                r##"<article class="panel{focus}" tabindex="-1" id="item-{key}">
<div class="line"><strong class="{class}">{description}</strong>"##
            )
            .unwrap();
            if let Some(index) = rank {
                write!(
                    panels,
                    "<b>{} / #{} in queue</b>",
                    field(&queue[index], "criticality").to_uppercase(),
                    index + 1
                )
                .unwrap();
            }
            write!(
                panels,
                "</div><h2>{}</h2><code>{}</code>",
                escape(m),
                escape(p)
            )
            .unwrap();
            render_evidence(&mut panels, grade);
            write!(
                panels,
                r##"<a class=back href="#cell-{key}">Back to matrix</a></article>"##
            )
            .unwrap();
        }
        let counts = &cal["by_module"][m];
        if counts.is_object() {
            write!(
                grid,
                "<td>{}/{}</td>",
                counts["target_met_count"], counts["required_cell_count"]
            )
            .unwrap();
        } else {
            grid.push_str("<td>-</td>");
        }
        grid.push_str("</tr>\n");
    }
    let mut gates = String::new();
    for gate in items(release, "external_gates") {
        let decision = if gate["met"] == true { "met" } else { "open" };
        write!(
            gates,
            "<span>{} / {}: {decision}</span>",
            field(gate, "criticality").to_uppercase(),
            field(gate, "id")
        )
        .unwrap();
    }
    let mut breakdown = String::new();
    for (name, counts) in cal["by_dimension"].as_object().into_iter().flatten() {
        let ratio = |total: &str, open: &str| {
            let n = counts[total].as_u64().unwrap_or(0);
            let missing = counts[open].as_u64().unwrap_or(0);
            if n == 0 {
                return "Not required".to_string();
            }
            let class = if missing > 0 { "incomplete" } else { "pass" };
            format!(
                "<span class={class}>{}/{n}</span>",
                n.saturating_sub(missing)
            )
        };
        write!(
            breakdown,
            "<tr><th scope=row>{}</th><td>{}</td><td>{}</td></tr>",
            escape(name),
            ratio("required_cell_count", "below_target_count"),
            ratio("scope_requirement_count", "scope_requirement_gap_count")
        )
        .unwrap();
    }
    let scopes = cal["scope_requirement_count"].as_u64().unwrap_or(0);
    let open = cal["scope_requirement_gap_count"].as_u64().unwrap_or(0);
    let dimensions = cal["required_dimension_count"].as_u64().unwrap_or(0);
    let shortfalls = cal["dimension_gap_count"].as_u64().unwrap_or(0);
    format!(
        r##"<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'">
<title>Kyuubiki / Coverage tensor</title>
<style>{STYLE}
{selected}td a:target,body:not(:has(:target)) a.initial {{outline: 2px solid #fff; outline-offset: 1px}}
{return_to_cell}.panel:target,body:not(:has(:target)) .panel.initial {{display:block}}
</style></head><body><main>
<header><div><b>KYUUBIKI &nbsp; / &nbsp; {line}</b><h1>Coverage tensor</h1></div>
<div class=metrics><div><b>Targets met</b><p>{met}<small> / {required}</small></p></div>
<div><b>Dimension grades met</b><p>{reached}<small> / {dimensions}</small></p></div>
<div><b>Scenarios met</b><p>{passed}<small> / {scopes}</small></p></div>
<div><b>Open P0 cells</b><p>{p0}</p></div></div></header>
<div class="gate line"><strong>Release: {decision}</strong><span>Modules with open targets: {open_modules}/{required_modules}</span>{gates}</div>
<div class=workspace>
<section><div class="line legend"><strong class=met>OK &nbsp; Met {met}</strong><strong class=scope>S &nbsp; Scenario only {scope_only}</strong><strong class=grade>G &nbsp; Grade only {grade_only}</strong><strong class=both>G+S &nbsp; Both {both}</strong>{unready}<span>&middot; &nbsp; Not required</span></div>
<p class=hint>Scroll across for more columns.</p>
<div class=scroll role=region aria-label="Coverage matrix" tabindex="0">
<table aria-label="Required module and paradigm targets">{grid}</tbody></table></div>
<p class=note>Select a cell to inspect its evidence and acceptance conditions. The external gate is separate from the P0 cell count.</p>
<details class=breakdown><summary>Evidence by dimension</summary>
<p>Each cell needs every required grade and every named scenario. A strong grade cannot fill in a missing scenario.</p>
<table aria-label="Evidence by dimension"><thead><tr><th scope=col>Dimension</th><th scope=col>Grades met</th><th scope=col>Scenarios met</th></tr></thead><tbody>{breakdown}</tbody></table>
</details></section>
<aside aria-label="Selected coordinate">{panels}</aside></div>
<footer>Retained evidence, not live test status or code coverage. &nbsp; {profile} / {mode}</footer>
</main></body></html>
"##,
        line = field(release, "current_checkpoint"),
        met = cal["target_met_count"],
        required = cal["required_cell_count"],
        reached = dimensions.saturating_sub(shortfalls),
        scope_only = cal["scope_only_gap_count"],
        grade_only = cal["grade_only_gap_count"],
        both = cal["combined_gap_count"],
        unready = match cal["not_ready_count"].as_u64() {
            Some(n) if n > 0 => format!("<strong class=other>? &nbsp; Not ready {n}</strong>"),
            _ => String::new(),
        },
        passed = scopes.saturating_sub(open),
        p0 = release["p0_coordinate_gap_count"],
        decision = field(release, "status"),
        open_modules = cal["open_module_count"],
        required_modules = cal["required_module_count"],
        profile = field(release, "profile_id"),
        mode = field(release, "gate_mode")
    )
}

fn render_evidence(html: &mut String, grade: &Value) {
    let requirements = items(grade, "qualification_requirements");
    let open = items(grade, "qualification_gaps").len();
    let achieved = field(grade, "achieved_grade");
    if status(grade).0 == "scope" {
        write!(
            html,
            "<p>Evidence grade met: <strong>{achieved}</strong>. Acceptance still pending.</p>"
        )
        .unwrap();
    } else {
        write!(
            html,
            "<p>Evidence: <strong>{achieved}</strong> &nbsp; Required: <strong>{}</strong></p>",
            field(grade, "target_grade")
        )
        .unwrap();
    }
    if !requirements.is_empty() {
        write!(
            html,
            "<h3>Scenarios &nbsp; {} open / {}</h3>",
            open,
            requirements.len()
        )
        .unwrap();
        for passed in [false, true] {
            for item in requirements.iter().filter(|r| r["met"] == passed) {
                render_scenario(html, item, passed);
            }
        }
    } else {
        html.push_str("<p>No named scenarios registered.</p>");
    }
    let shortfalls = items(grade, "below_target_dimensions");
    write!(
        html,
        "<h3>Dimension grades &nbsp; {} below target</h3>",
        shortfalls.len()
    )
    .unwrap();
    for d in items(grade, "dimension_grades") {
        let (mark, goal) = if shortfalls.contains(&d["dimension"]) {
            (
                " shortfall",
                format!(" &rarr; {}", field(grade, "target_grade")),
            )
        } else {
            ("", String::new())
        };
        write!(
            html,
            "<div class=\"line dimension{mark}\"><code>{}</code><span><strong>{}</strong>{goal}</span></div>",
            field(d, "dimension"),
            field(d, "grade")
        )
        .unwrap();
    }
    let claims = items(grade, "claims");
    if !claims.is_empty() {
        write!(
            html,
            "<details><summary>Evidence claims ({})</summary><ul>",
            claims.len()
        )
        .unwrap();
        for c in claims {
            write!(
                html,
                "<li>{} / {} / {}</li>",
                field(c, "id"),
                field(c, "status"),
                field(c, "grade")
            )
            .unwrap();
        }
        html.push_str("</ul></details>");
    }
}

fn render_scenario(html: &mut String, item: &Value, passed: bool) {
    let (class, label) = if passed {
        ("pass", "Met")
    } else {
        ("pending", "Open")
    };
    // A cell may meet its general grade with evidence from a different journey.
    write!(
        html,
        "<details><summary><b class={class}>{label}</b> {}</summary>\
         <div class=\"line scenario-grade\"><span>{}</span>\
         <span>Current: <strong>{}</strong></span><span>Target: <strong>{}</strong></span></div>\
         <p>{}</p><code>{}</code>",
        field(item, "id"),
        field(item, "dimension"),
        field(item, "achieved_grade"),
        field(item, "target_grade"),
        field(item, "acceptance"),
        field(item, "scope")
    )
    .unwrap();
    let claims = string_array(item, "claims");
    if claims.is_empty() {
        html.push_str("<div class=scenario-links>No scenario claim registered.</div>");
    } else {
        html.push_str("<div class=scenario-links>Scenario claims<ul>");
        for id in claims {
            write!(html, "<li>{}</li>", escape(&id)).unwrap();
        }
        html.push_str("</ul></div>");
    }
    for receipt in items(item, "retained_receipts") {
        write!(html, "<div class=receipt>Retained record &middot; {}<br><code>{}</code><br>SHA-256 <code>{}</code></div>",
            field(receipt, "claim_id"), field(receipt, "path"), field(receipt, "sha256")).unwrap();
    }
    html.push_str("</details>");
}

const STYLE: &str = r#"
:root{color-scheme:dark;--paper:#161d25;--rule:#32404c;--text:#edf3f8;--dim:#a7bac8;--accent:#77d9dd}
*{box-sizing:border-box}
body{margin:0;background:linear-gradient(145deg,#101d24,#0e131b 65%);color:var(--text);font:14px/1.45 "Avenir Next","Trebuchet MS",sans-serif;min-height:100vh}
main{max-width:1720px;margin:auto;padding:clamp(14px,2.2vw,36px)}
header,.metrics,.line{display:flex;align-items:center;flex-wrap:wrap;gap:12px;justify-content:space-between}
header{align-items:end;margin-bottom:18px}
b,h3{letter-spacing:.09em;color:var(--accent);font-size:11px;text-transform:uppercase}
h1,h2,h3,p{margin:0}
h1{font-size:clamp(26px,3vw,38px);line-height:1.2;letter-spacing:-.04em}
h2{font-size:22px;letter-spacing:-.025em;margin-top:16px}
h3{margin-top:20px;margin-bottom:7px}
p{margin-top:10px}
small{font-size:15px;color:var(--dim)}
.metrics{gap:clamp(12px,3vw,44px)}
.metrics p{font-size:26px;font-variant-numeric:tabular-nums;line-height:1.1;font-weight:bold;margin:3px 0 0}
.gate{background:#22313c;border-left:3px solid var(--accent);padding:8px 14px;margin:0 0 14px}
.gate span,footer,.note,aside p,ul{color:var(--dim)}
.gate strong{text-transform:capitalize}
.workspace{display:grid;grid-template-columns:minmax(0,1fr) minmax(324px,26%);align-items:start;gap:14px}
section,.panel{background:var(--paper);border:1px solid var(--rule);border-radius:9px;min-width:0}
section{padding:12px}
.legend{justify-content:start;gap:8px;font-size:12px;margin:0 0 10px}
.legend strong,.panel .line:first-child strong{padding:5px 10px;border-radius:4px;font-size:12px}
.legend span{color:var(--dim);margin-left:6px}
.scroll{overflow:auto;scroll-padding-left:182px}
table,code,footer{font:12px/1.5 "SFMono-Regular",Consolas,"Liberation Mono",monospace}
table{width:100%;border-spacing:4px;table-layout:fixed;min-width:825px;text-align:center}
th{font-weight:500;color:var(--dim)}
thead th{font:600 11px/1.3 "Avenir Next","Trebuchet MS",sans-serif;overflow-wrap:anywhere;padding:5px 0}
th:first-child{position:sticky;left:0;text-align:left;width:176px;background:var(--paper);overflow-wrap:anywhere;z-index:1}
tr:hover th{color:var(--text)}
td{padding:0}
td a{display:block;border-radius:4px;text-decoration:none;font-size:12px;font-weight:700;line-height:clamp(29px,3.9vh,38px)}
td a:hover{filter:brightness(1.35)}
td.optional{color:#768595;background:#1c2530;border-radius:4px;font-size:16px}
tbody tr:hover td.optional{background:#27343e}
.met{background:#173e39;color:#79eacf}
.scope{background:#49381f;color:#ffcf7d}
.grade{background:#213f5a;color:#9cd0ff}
.both{background:#512d36;color:#ffb1ad}
.other{background:#394550;color:white}
.note,footer{font-size:12px;padding:0 4px}
footer{margin-top:16px}
aside{min-width:0;overflow-wrap:anywhere}
.panel{padding:16px;display:none;scroll-margin-top:8px}
.panel p strong,summary{color:var(--text)}
summary{cursor:pointer;padding:10px 0;line-height:1.45;font-size:13px}
summary:hover,.back{color:var(--accent)}
summary b{font-size:10px;letter-spacing:.04em;margin-right:5px}
.pass{color:#79eacf}
.pending{color:#ffcf7d}
code{color:#bfced8}
details,.dimension{border-top:1px solid var(--rule)}
details[open]{padding-bottom:12px}
.breakdown{margin:10px 4px 0;color:var(--dim);padding-bottom:0}
.breakdown summary{font-weight:600;color:var(--accent)}
.breakdown table{min-width:0;width:100%}
.breakdown th:first-child{position:static;width:44%}
.breakdown td{overflow-wrap:anywhere;background:#1d2730}
.breakdown .incomplete{color:#ffcf7d}
details p{margin:0 0 9px;font-size:13px}
.scenario-grade,.scenario-links{font-size:12px;gap:6px;color:var(--dim)}
.scenario-grade{margin:5px 0 8px}
.scenario-grade strong{color:var(--text)}
.scenario-links{margin-top:9px}
.scenario-links ul{margin:3px 0 0}
ul{padding-left:18px;font-size:12px}
.dimension{padding:6px 0;gap:3px;font-size:12px}
.dimension.shortfall>span{color:#ffcf7d}
.receipt{color:var(--dim);margin-top:9px;padding-left:10px;border-left:2px solid var(--rule);font-size:12px}
.receipt code{user-select:all}
.back{display:inline-block;margin-top:10px;font-size:13px}
:focus-visible{outline:2px solid white;outline-offset:1px}
@media(min-width:1251px){.panel{max-height:max(410px,calc(100vh - 200px));overflow:auto}}
@media(max-width:1250px){.workspace{grid-template-columns:minmax(0,1fr)}}
.hint{display:none}
@media(max-width:930px){.hint{display:block;margin:0 0 5px 4px;color:var(--dim);font-size:12px}}
@media(max-width:650px){
main{padding:10px}section{padding:7px}header{align-items:start}
.metrics{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));width:100%;gap:8px}.metrics b{font-size:10px}.metrics p{font-size:22px}
.gate{gap:4px;font-size:12px}.legend{gap:5px}.legend strong{padding:4px 6px}
th:first-child{width:113px;font-size:11px}.scroll{scroll-padding-left:120px}
td a{line-height:39px}.panel{padding:13px}
}
"#;

#[cfg(test)]
mod tests {
    use super::*;
    use crate::module_function_tensor::{build_tensor_report, recalibration_tests::current};

    #[test]
    fn scenario_panel_keeps_its_own_grade_and_claims() {
        let mut html = String::new();
        let scenario = serde_json::json!({
            "id": "uncertain-save", "met": false, "dimension": "recovery",
            "achieved_grade": "verified", "target_grade": "qualified",
            "scope": "old & new", "claims": ["owner<1>"]
        });
        let cell = serde_json::json!({
            "state": "below_target", "gap_steps": 0,
            "achieved_grade": "verified", "target_grade": "verified",
            "qualification_requirements": [scenario], "qualification_gaps": [scenario],
            "dimension_grades": [{"dimension": "recovery", "grade": "qualified"}],
            "claims": [{"id":"another-journey", "grade":"qualified", "status":"proven"}]
        });
        render_evidence(&mut html, &cell);
        assert!(
            html.contains(
                "Evidence grade met: <strong>verified</strong>. Acceptance still pending."
            )
        );
        let detail = html
            .split_once("<details>")
            .unwrap()
            .1
            .split_once("</details>")
            .unwrap()
            .0;
        assert!(detail.contains("Open</b> uncertain-save"));
        assert!(detail.contains("Current: <strong>verified</strong>"));
        assert!(detail.contains("Target: <strong>qualified</strong>"));
        assert!(detail.contains("owner&lt;1&gt;"));
        assert!(detail.contains("old &amp; new"));
        assert!(!detail.contains("another-journey"));
    }

    #[test]
    fn offline_matrix_links_only_required_cells_and_keeps_scopes_separate() {
        let (root, tensor, topology, matrix) = current();
        let mut report = build_tensor_report(&root, &tensor, &topology, &matrix).unwrap();
        report["release_readiness"]["profile_id"] = Value::from("<script>unsafe</script>");
        let html = render(&report);
        assert!(!html.contains("<script"));
        assert!(html.contains("&lt;script&gt;unsafe&lt;/script&gt;"));
        let cal = &report["evidence_grade_calibration"];
        for (needle, count) in [
            ("href=\"#item-", "required_cell_count"),
            ("id=\"item-", "required_cell_count"),
            ("<a class=\"met", "target_met_count"),
            ("<a class=\"scope", "scope_only_gap_count"),
            ("Acceptance still pending.", "scope_only_gap_count"),
            ("<a class=\"grade", "grade_only_gap_count"),
            ("<a class=\"both", "combined_gap_count"),
            ("class=\"line dimension shortfall\"", "dimension_gap_count"),
            ("class=pending>", "scope_requirement_gap_count"),
            ("class=\"line scenario-grade\"", "scope_requirement_count"),
            ("class=scenario-links>", "scope_requirement_count"),
        ] {
            assert_eq!(
                html.matches(needle).count() as u64,
                cal[count].as_u64().unwrap(),
                "{count}"
            );
        }
        assert_eq!(html.matches("class=\"panel initial\"").count(), 1);
        let top = &report["release_readiness"]["planning_queue"][0];
        let initial = html
            .split("class=\"panel initial\"")
            .nth(1)
            .unwrap()
            .split("</article>")
            .next()
            .unwrap();
        assert!(initial.contains(top["module_id"].as_str().unwrap()));
        assert!(initial.contains(top["paradigm"].as_str().unwrap()));
    }
}
