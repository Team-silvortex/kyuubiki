use std::env;
use std::path::{Path, PathBuf};
use std::process::ExitCode;

fn main() -> ExitCode {
    let mut args = env::args_os().skip(1).peekable();
    // Both thin wrappers forward the original command line (including %* on Windows).
    if args
        .peek()
        .is_some_and(|v| v.eq_ignore_ascii_case("dev-disk"))
    {
        args.next();
    }
    match repo_root().and_then(|root| kyuubiki_dev_disk::run(&root, args.collect())) {
        Ok(code) => ExitCode::from(code),
        Err(message) => {
            eprintln!("dev-disk: {message}");
            ExitCode::FAILURE
        }
    }
}

fn repo_root() -> Result<PathBuf, String> {
    fn is_repo(path: &Path) -> bool {
        path.join("workers/rust/Cargo.toml").is_file() && path.join("scripts/kyuubiki").is_file()
    }
    if let Some(root) = env::var_os("KYUUBIKI_REPO_ROOT").map(PathBuf::from) {
        return is_repo(&root)
            .then_some(root)
            .ok_or_else(|| "invalid KYUUBIKI_REPO_ROOT".to_string());
    }
    env::current_dir()
        .map_err(|error| error.to_string())?
        .ancestors()
        .find(|path| is_repo(path))
        .map(Path::to_path_buf)
        .ok_or_else(|| "run dev-disk inside a Kyuubiki checkout".to_string())
}
