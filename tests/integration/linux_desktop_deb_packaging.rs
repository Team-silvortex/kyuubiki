//! Run on Ubuntu with rustc --edition=2021 --test, no GUI or root privileges required.
#[path = "../../workers/rust/crates/script-runner/src/desktop_install/linux_launcher.rs"]
mod linux_launcher;

use std::{env, fs, path::Path, process::Command};

fn checked(cmd: &mut Command) -> String {
    let out = cmd.output().expect("run packaging tool");
    assert!(
        out.status.success(),
        "{cmd:?}: {} {}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    );
    String::from_utf8_lossy(&out.stdout).trim().to_owned()
}

#[test]
fn tauri_debs_expose_three_distinct_menu_entries() {
    let repo = env::current_dir().unwrap();
    let cli =
        Path::new(&env::var_os("KYUUBIKI_TEST_TAURI").expect("path to locked Linux Tauri CLI"))
            .canonicalize()
            .unwrap();
    let temp = checked(Command::new("mktemp").args(["-d", "-t", "kyuubiki-menu-test.XXXXXXXX"]));
    struct Cleanup(String);
    impl Drop for Cleanup {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    let fixture = Cleanup(temp);
    for (role, title) in [
        ("hub", "Hub"),
        ("installer", "Installer"),
        ("workbench", "Workbench"),
    ] {
        let app = Path::new(&fixture.0).join(role);
        let tauri = app.join("src-tauri");
        let original = repo.join(format!("apps/{role}-gui/src-tauri"));
        let exe = format!("kyuubiki-{role}-gui");
        let name = format!("Kyuubiki {title}");
        fs::create_dir_all(tauri.join("src")).unwrap();
        fs::create_dir(app.join("ui")).unwrap();
        for file in ["tauri.conf.json", "tauri.linux.conf.json"] {
            fs::copy(original.join(file), tauri.join(file)).unwrap();
        }
        std::os::unix::fs::symlink(original.join("icons"), tauri.join("icons")).unwrap();
        fs::write(tauri.join("Cargo.toml"), format!(
            "[package]\nname = '{exe}'\nversion = '0.0.0'\nedition = '2021'\nauthors = ['Packaging Test']\n"
        )).unwrap();
        fs::write(tauri.join("src/main.rs"), "fn main() {}").unwrap();
        // Only packaging is under test; never label the inert binary as a candidate.
        let target = tauri.join("target");
        fs::create_dir_all(target.join("release")).unwrap();
        fs::copy("/usr/bin/true", target.join("release").join(&exe)).unwrap();
        checked(
            Command::new(&cli)
                .current_dir(&app)
                .env("CARGO_TARGET_DIR", &target)
                .args([
                    "bundle",
                    "--ci",
                    "--bundles",
                    "deb",
                    "--config",
                    r#"{"version":"0.0.0"}"#,
                ]),
        );
        let packages: Vec<_> = fs::read_dir(target.join("release/bundle/deb"))
            .unwrap()
            .map(|f| f.unwrap().path())
            .filter(|p| p.extension().is_some_and(|e| e == "deb"))
            .collect();
        assert_eq!(packages.len(), 1);
        let package = &packages[0];
        for (field, expected) in [
            ("Package", format!("kyuubiki-{role}")),
            ("Version", "0.0.0".into()),
            (
                "Architecture",
                checked(Command::new("dpkg").arg("--print-architecture")),
            ),
        ] {
            assert_eq!(
                checked(
                    Command::new("dpkg-deb")
                        .arg("--field")
                        .arg(package)
                        .arg(field)
                ),
                expected
            );
        }
        let unpacked = app.join("unpacked");
        checked(
            Command::new("dpkg-deb")
                .arg("--extract")
                .arg(package)
                .arg(&unpacked),
        );
        let launcher = unpacked.join(format!("usr/share/applications/{name}.desktop"));
        checked(Command::new("desktop-file-validate").arg(&launcher));
        let verify = || linux_launcher::verify(&repo, &unpacked, &name, &exe, role);
        verify().unwrap();
        let entry = fs::read_to_string(&launcher).unwrap();
        fs::write(
            &launcher,
            entry.replace(&format!("Exec={exe}"), "Exec=wrong-gui"),
        )
        .unwrap();
        assert!(verify().unwrap_err().contains("desktop Exec"));
        fs::write(&launcher, entry).unwrap();
        let icon = unpacked.join(format!("usr/share/icons/hicolor/48x48/apps/{exe}.png"));
        let foreign = if role == "hub" { "workbench" } else { "hub" };
        fs::copy(
            repo.join(format!("apps/{foreign}-gui/src-tauri/icons/linux/48.png")),
            &icon,
        )
        .unwrap();
        assert!(verify().unwrap_err().contains("wrong 48px role icon"));
        fs::remove_file(icon).unwrap();
        assert!(verify().unwrap_err().contains("missing"));
        println!("{name}: real deb launcher, executable and five icon sizes verified");
    }
}
