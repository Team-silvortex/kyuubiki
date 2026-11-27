use super::{
    ReplacementRule, VersionKind, extract_local_hrefs, required_snippets, resolve_local_href,
    semver_major, semver_minor, sync_replacements,
};

#[test]
fn resolves_local_link_resources_without_query_or_fragment() {
    let source = std::path::Path::new("docs/chapter.html");
    for href in [
        "./guide.html#recovery",
        "./guide.html?language=en#recovery",
        "./guide.html#recovery?detail=1",
    ] {
        assert_eq!(
            resolve_local_href(source, href),
            std::path::Path::new("docs/guide.html")
        );
    }
    assert_eq!(resolve_local_href(source, "?language=en#recovery"), source);
    assert_eq!(resolve_local_href(source, "#recovery"), source);
    assert_eq!(
        resolve_local_href(source, "missing.html#recovery"),
        std::path::Path::new("docs/missing.html")
    );
}

#[test]
fn extracts_local_hrefs_like_the_legacy_checker() {
    let hrefs = extract_local_hrefs(
        r##"<a href="./book.html">book</a><a href="#local">local</a><a href="https://example.invalid">remote</a>"##,
    );
    assert_eq!(hrefs, vec!["./book.html"]);
}

#[test]
fn required_snippets_cover_hub_mirrors() {
    assert!(required_snippets("apps/hub-gui/ui/docs/index.html").contains(&"Open central book"));
    assert!(required_snippets("docs/book-ch08-reading-paths.html").contains(&"docs/README.md"));
}

#[test]
fn replacement_rule_updates_semver_tokens() {
    let rule = ReplacementRule {
        prefix: "Current line: moxi ".to_string(),
        suffix: "<",
        replacement: "2.0.0".to_string(),
        version_kind: VersionKind::Semver,
    };
    assert_eq!(
        rule.apply("Current line: moxi 1.19.0<"),
        "Current line: moxi 2.0.0<"
    );
}

#[test]
fn replacement_rule_updates_product_line_tokens() {
    let rule = ReplacementRule {
        prefix: "Current line: moxi ".to_string(),
        suffix: "<",
        replacement: "3.x".to_string(),
        version_kind: VersionKind::Line,
    };
    assert_eq!(
        rule.apply("Current line: moxi 2.x<"),
        "Current line: moxi 3.x<"
    );
}

#[test]
fn sync_rules_update_every_version_surface() {
    let replacements = sync_replacements("2.2.8", "2.1.7", "moxi 2.x", "2.2");
    let apply = |path: &str, text: &str| {
        replacements
            .iter()
            .find(|(candidate, _)| *candidate == path)
            .unwrap()
            .1
            .iter()
            .fold(text.to_string(), |next, rule| rule.apply(&next))
    };
    assert_eq!(
        apply(
            "docs/book.html",
            "Version line: moxi 2.x; Current development: 2.0.0; Shipping version: 2.0.1"
        ),
        "Version line: moxi 2.x; Current development: 2.2.8; Shipping version: 2.1.7"
    );
    assert_eq!(
        apply(
            "apps/hub-gui/ui/docs/installation-integrity.html",
            "Shipping version: 2.0.0"
        ),
        "Shipping version: 2.1.7"
    );
    assert_eq!(
        apply(
            "apps/hub-gui/ui/docs/current-line.html",
            "<h1>moxi 2.x</h1>The current development point is <code>moxi 2.x</code>. The line began at <code>moxi 2.0.0</code>."
        ),
        "<h1>moxi 2.x</h1>The current development point is <code>moxi 2.2.8</code>. The line began at <code>moxi 2.0.0</code>."
    );
}

#[test]
fn semver_minor_keeps_major_and_minor() {
    assert_eq!(semver_major("2.2.8").unwrap(), "2");
    assert_eq!(semver_minor("1.20.0").unwrap(), "1.20");
}

#[test]
fn daji_minor_sync_updates_current_source_copy_without_relabeling_installed_history() {
    let replacements = sync_replacements("3.5.0", "3.5.0", "daji 3.5.0", "3.5");
    for (path, before, expected) in [
        (
            "apps/hub-gui/ui/docs/current-line.html",
            "Source package metadata targets <code>3.4.5</code>; installed baseline <code>daji 3.4.0</code>.",
            "Source package metadata targets <code>3.5.0</code>; installed baseline <code>daji 3.4.0</code>.",
        ),
        (
            "docs/book-ch02-version-line.html",
            "At the current 3.4.7 checkpoint<h2>Daji 3.4.7 checkpoint</h2>Source and package metadata now target <code>daji 3.4.7</code>; historical <code>3.4.0</code>.",
            "At the current 3.5.0 checkpoint<h2>Daji 3.5.0 checkpoint</h2>Source and package metadata now target <code>daji 3.5.0</code>; historical <code>3.4.0</code>.",
        ),
    ] {
        let rules = &replacements
            .iter()
            .find(|(file, _)| *file == path)
            .unwrap()
            .1;
        let apply = |text: &str| {
            rules
                .iter()
                .fold(text.to_string(), |text, rule| rule.apply(&text))
        };
        assert_eq!(apply(before), expected, "{path}");
        assert_eq!(apply(expected), expected, "idempotent sync: {path}");
    }
}

#[test]
fn daji_patch_sync_preserves_historical_versions() {
    let rules = sync_replacements("3.0.1", "3.0.1", "daji 3.0.1", "3.0");
    let (_, rules) = rules
        .iter()
        .find(|(path, _)| *path == "docs/book.html")
        .unwrap();
    let text = rules.iter().fold(
        "One book for daji 3.0.0; historical moxi 2.20.1".to_string(),
        |text, rule| rule.apply(&text),
    );
    assert_eq!(text, "One book for daji 3.0.1; historical moxi 2.20.1");
}

#[test]
fn ui_contract_sync_updates_release_line_without_changing_protocol_version() {
    for (version, minor) in [("3.2.1", "3.2"), ("3.3.0", "3.3")] {
        let replacements = sync_replacements(version, "3.1.2", &format!("daji {version}"), minor);
        for (path, before, after) in [
            (
                "docs/ui-automation-contract.html",
                "<div class=\"eyebrow\">daji 3.0.x</div><span>Contract version: 2</span>",
                format!(
                    "<div class=\"eyebrow\">daji {minor}.x</div><span>Contract version: 2</span>"
                ),
            ),
            (
                "docs/ui-automation-contract.json",
                "{\"version\": \"3.0.x\", \"contractVersion\": 2}",
                format!("{{\"version\": \"{minor}.x\", \"contractVersion\": 2}}"),
            ),
        ] {
            let rules = &replacements
                .iter()
                .find(|(file, _)| *file == path)
                .unwrap()
                .1;
            let apply = |text: String| rules.iter().fold(text, |text, rule| rule.apply(&text));
            assert_eq!(apply(before.to_string()), after, "{path}");
            assert_eq!(
                apply(after.clone()),
                after,
                "sync must be idempotent: {path}"
            );
        }
    }
}
