use serde::Deserialize;

#[derive(Deserialize)]
struct Report {
    format: Option<String>,
    progress: Option<serde_json::Value>,
    selection: Option<serde_json::Value>,
    readout: Readout,
    #[serde(rename = "jobGroup")]
    group: String,
}

#[derive(Deserialize)]
struct Readout {
    language: String,
    caption: String,
    title: String,
    facts: Vec<(String, String)>,
    notes: Vec<String>,
    caution: Option<String>,
    spec: String,
    details: String,
}

fn text(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

// The renderer owns all markup. No script, active content, local resource
// references, or filenames from the model or the embedded Workbench.
pub(super) fn render(json: &str) -> Result<String, String> {
    let Report {
        format,
        progress,
        selection,
        readout: r,
        group,
    } = serde_json::from_str(json).map_err(|_| "study_document:readout")?;
    let valid_rows =
        match format.as_deref() {
            // One summary per design followed by one fact per admitted job.
            Some("kyuubiki.stand-lese/v1") => progress
                .and_then(|p| p["jobs"].as_u64())
                .is_some_and(|jobs| {
                    matches!(jobs, 3 | 6 | 9 | 12) && r.facts.len() == 3 + jobs as usize
                }),
            _ => (1..=10).contains(&r.facts.len()),
        };
    if !valid_rows || r.notes.len() > 10 {
        return Err("study_document:readout".into());
    }
    // Some reports already include the brand in their caption. Keep the
    // selected trial visible in the tab without changing the saved readout.
    let (tab, caption) = match r.caption.strip_prefix("Kyuubiki · ") {
        Some(label) => (r.title.as_str(), label),
        None => (r.caption.as_str(), r.caption.as_str()),
    };
    // Only a Harness report has exactly one fact per trial in trial order.
    let comparison = format.as_deref() == Some("kyuubiki.harness-lese/v1");
    let selected = selection.as_ref().and_then(|s| s.as_u64());
    let facts = r
        .facts
        .iter()
        .enumerate()
        .map(|(i, (label, value))| {
            let marker = if comparison && selected == Some(i as u64 + 1) {
                r#" aria-current="true""#
            } else {
                ""
            };
            format!(
                "<div{marker}><dt>{}</dt><dd>{}</dd></div>",
                text(label),
                text(value)
            )
        })
        .collect::<String>();
    let notes = r
        .notes
        .iter()
        .map(|s| format!("<p>{}</p>", text(s)))
        .collect::<String>();
    let (layout, before, after) = if comparison {
        (r#" class="trials""#, notes.as_str(), "")
    } else {
        ("", "", notes.as_str())
    };
    let notice = r
        .caution
        .map(|s| format!("<aside>{}</aside>", text(&s)))
        .unwrap_or_default();
    Ok(format!(
        r#"<!doctype html>
<html lang="{}"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Kyuubiki · {}</title>
<style>
*{{box-sizing:border-box}}
body{{margin:0 auto;padding:clamp(16px,5vw,64px);max-width:980px;color:#193446;background:#fbfcfd;
font:16px/1.55 'Avenir Next','Segoe UI','PingFang SC',sans-serif;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}}
header{{padding:0 0 10px;border-bottom:3px solid #117674;display:flex;flex-wrap:wrap;justify-content:space-between;gap:8px}}
header b{{letter-spacing:.12em;color:#116866}}h1{{font-size:clamp(23px,4vw,36px);line-height:1.25}}
dl{{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(218px,100%),1fr));margin:24px 0;gap:1px;background:#d7e1e6;border:1px solid #d7e1e6}}
dl div{{background:white;padding:14px}}dt,footer{{font-size:14px;color:#486074}}dd{{font-size:20px;font-weight:600;margin:4px 0 0}}
aside{{padding:14px 16px;background:#fff3d8;border-left:4px solid #bc7622;color:#693606}}
footer{{margin-top:24px;border-top:1px solid #c4d4dd}}
summary{{cursor:pointer;color:#0b6666;padding:16px 0}}pre{{font-size:13px;white-space:pre-wrap;overflow-wrap:anywhere}}
.trials>p{{margin:6px 0}}.trials>p:first-of-type{{color:#486074;font-size:14px}}
.trials dl{{grid-template-columns:minmax(0,1fr);margin:18px 0}}
.trials dl div{{display:grid;grid-template-columns:minmax(130px,25%) minmax(0,1fr);gap:12px;border-inline-start:4px solid transparent}}
.trials dt{{font-weight:600}}.trials dd{{margin:0;font-size:16px;font-weight:500}}
.trials [aria-current]{{border-inline-start-color:#117674;background:#eff9f7}}
.trials [aria-current] dt{{color:#095f5d;text-decoration:underline;text-underline-offset:3px}}
@media (max-width:600px){{.trials dl div{{grid-template-columns:minmax(0,1fr);gap:4px}}}}
@media print{{body{{background:white;padding:0}}details{{display:none}}aside,dl{{break-inside:avoid}}.trials dl{{display:block;break-inside:auto}}.trials dl div{{break-inside:avoid;border-bottom:1px solid #d7e1e6}}}}
</style></head><body>
<header><b>KYUUBIKI</b><span>{}</span></header><main{layout}>
<h1>{}</h1>{before}<dl>{facts}</dl>{after}{notice}</main>
<footer><p>{}</p><code>{}</code></footer>
<details><summary>{} · JSON</summary><pre>{}</pre></details>
</body></html>"#,
        text(&r.language),
        text(tab),
        text(caption),
        text(&r.title),
        text(&r.spec),
        text(&group),
        text(&r.details),
        text(json)
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stand_page_needs_all_three_summaries_and_exactly_the_admitted_jobs() {
        for count in [0, 3, 6, 9, 10, 11, 12, 13, 15, 18] {
            let mut raw = serde_json::json!({
                "format":"kyuubiki.stand-lese/v1", "jobGroup":"stand",
                "readout":{"language":"en","caption":"Study","title":"Stand","details":"Data",
                    "notes":[],"spec":"N","facts":vec![["Label","Value"];count]}
            });
            assert!(render(&raw.to_string()).is_err());
            for jobs in [0, 3, 6, 9, 10, 12, 15] {
                raw["progress"] = serde_json::json!({"jobs": jobs});
                assert_eq!(
                    render(&raw.to_string()).is_ok(),
                    matches!(jobs, 3 | 6 | 9 | 12) && count == jobs + 3
                );
            }
            raw["format"] = serde_json::json!("kyuubiki.beam-lese/v1");
            assert_eq!(render(&raw.to_string()).is_ok(), (1..=10).contains(&count));
        }
    }

    #[test]
    fn harness_explains_the_decision_before_the_rows_and_marks_only_the_selected_record() {
        let mut data = serde_json::json!({
            "format": "kyuubiki.harness-lese/v1", "jobGroup": "p1", "selection": 2,
            "readout": {
                "language": "zh-CN", "caption": "Kyuubiki · Harness / Lese",
                "title": "Trial #2", "details": "Data", "spec": "Project",
                "notes": ["0.45 → 0.44", "Selection criteria: A < B"],
                "facts": [["#1 · A", "0.44"], ["#2 · B", "0.41"]]
            }
        });
        let json = data.to_string();
        let html = render(&json).unwrap();
        assert!(html.find("A &lt; B").unwrap() < html.find("<dl>").unwrap());
        assert_eq!(html.matches("aria-current=\"true\"").count(), 1);
        assert!(html.contains("<div aria-current=\"true\"><dt>#2 · B</dt>"));
        assert!(html.contains(&format!("<pre>{}</pre>", text(&json))));
        data["format"] = serde_json::json!("kyuubiki.beam-lese/v1");
        let other = render(&data.to_string()).unwrap();
        assert!(!other.contains("aria-current=\"true\""));
        assert!(other.find("<dl>").unwrap() < other.find("A &lt; B").unwrap());
    }

    #[test]
    fn branded_study_uses_the_trial_title_and_a_single_brand() {
        let raw = serde_json::json!({
            "jobGroup": "p1",
            "readout": {
                "language": "en", "caption": "Kyuubiki · Harness / Lese",
                "title": "Trial <A> & B #1", "details": "Data",
                "notes": [], "spec": "Project", "facts": [["#1", "1 N"]]
            }
        })
        .to_string();
        let html = render(&raw).unwrap();
        assert!(html.contains("<title>Kyuubiki · Trial &lt;A&gt; &amp; B #1</title>"));
        assert!(html.contains("<b>KYUUBIKI</b><span>Harness / Lese</span>"));
        assert!(html.contains(&format!("<pre>{}</pre>", text(&raw))));
    }

    #[test]
    fn offline_report_only_renders_text_and_keeps_the_original_record() {
        let raw = serde_json::json!({
            "jobGroup": "beam-study-1",
            "readout": {
                "language":"en", "caption":"Cantilever", "title":"A & B", "details":"Data",
                "notes":["<b>study</b>"], "spec":"1 / 2 / 3 N", "facts":[["Mass", "35 g"]],
                "caution":"</aside><img src=x>"
            }
        })
        .to_string();
        let html = render(&raw).unwrap();
        assert!(html.contains("<title>Kyuubiki · Cantilever</title>"));
        assert!(html.contains("A &amp; B") && html.contains("default-src 'none'"));
        assert!(!html.contains("<img") && !html.contains("<script"));
        assert!(html.contains(&format!("<pre>{}</pre>", text(&raw))));
        assert!(render("{}").is_err());
    }
}
