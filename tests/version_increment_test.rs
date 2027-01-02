//! Behaviour tests for `scripts/version-increment.sh` (issue #818).
//!
//! The helper is the single reader/writer of the manifest's `[package].version`
//! field: CI calls it on every pull request so each merged change carries a new
//! version, and `scripts/needs_rebuild.sh` calls it to decide whether the
//! deployed binary is stale. These tests execute the real script against
//! throw-away manifests and git repositories and assert on observable
//! behaviour — stdout, exit codes and the bytes left on disk.

use std::path::{Path, PathBuf};
use std::process::{Command, Output};

use tempfile::TempDir;

const MANIFEST: &str = concat!(
    "[package]\n",
    "name = \"grq-validation\"\n",
    "version = \"1.2.3\"\n",
    "edition = \"2021\"\n",
    "\n",
    "[dependencies]\n",
    "csv = \"1.3\"\n",
);

fn script() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("scripts/version-increment.sh")
}

fn run(args: &[&str]) -> Output {
    Command::new("bash")
        .arg(script())
        .args(args)
        .output()
        .expect("run version-increment.sh")
}

fn stdout(output: &Output) -> String {
    String::from_utf8_lossy(&output.stdout).trim().to_string()
}

fn combined(output: &Output) -> String {
    let mut text = String::from_utf8_lossy(&output.stdout).into_owned();
    text.push_str(&String::from_utf8_lossy(&output.stderr));
    text
}

/// A temporary directory holding a manifest at `Cargo.toml`.
fn manifest_dir() -> (TempDir, PathBuf) {
    let dir = TempDir::new().expect("temp dir");
    let manifest = dir.path().join("Cargo.toml");
    std::fs::write(&manifest, MANIFEST).expect("write manifest");
    (dir, manifest)
}

fn git(dir: &Path, args: &[&str]) {
    let output = Command::new("git")
        .args(args)
        .current_dir(dir)
        .output()
        .unwrap_or_else(|error| panic!("git {args:?}: {error}"));
    assert!(
        output.status.success(),
        "git {args:?} failed: {}",
        combined(&output)
    );
}

/// A temporary git repository whose single `main` commit holds the manifest.
fn git_repo() -> (TempDir, PathBuf) {
    git_repo_with_version("1.2.3")
}

fn git_repo_with_version(version: &str) -> (TempDir, PathBuf) {
    let (dir, manifest) = manifest_dir();
    std::fs::write(&manifest, MANIFEST.replacen("1.2.3", version, 1)).expect("write manifest");
    let path = dir.path();
    git(path, &["init", "--initial-branch=main"]);
    git(path, &["config", "user.email", "test@example.com"]);
    git(path, &["config", "user.name", "Test"]);
    git(path, &["add", "Cargo.toml"]);
    git(path, &["commit", "-m", "seed"]);
    (dir, manifest)
}

fn version_in(manifest: &Path) -> String {
    let text = std::fs::read_to_string(manifest).expect("read manifest");
    text.lines()
        .find(|line| line.trim_start().starts_with("version"))
        .and_then(|line| line.split('"').nth(1))
        .expect("manifest version")
        .to_string()
}

#[test]
fn get_version_prints_the_package_version() {
    let (_dir, manifest) = manifest_dir();

    let output = run(&["--get-version", "--manifest", manifest.to_str().unwrap()]);

    assert!(output.status.success(), "{}", combined(&output));
    assert_eq!(stdout(&output), "1.2.3");
}

#[test]
fn get_version_fails_loudly_when_the_manifest_is_missing() {
    let dir = TempDir::new().expect("temp dir");
    let missing = dir.path().join("nope/Cargo.toml");

    let output = run(&["--get-version", "--manifest", missing.to_str().unwrap()]);

    assert!(
        !output.status.success(),
        "a missing manifest must not be reported as success: {}",
        combined(&output)
    );
    assert!(
        combined(&output).contains("not found"),
        "the error must name the missing manifest, got: {}",
        combined(&output)
    );
}

#[test]
fn bump_patch_writes_the_next_patch_version() {
    let (_dir, manifest) = manifest_dir();

    let output = run(&["--bump-patch", "--manifest", manifest.to_str().unwrap()]);

    assert!(output.status.success(), "{}", combined(&output));
    assert_eq!(stdout(&output), "1.2.4");
    assert_eq!(version_in(&manifest), "1.2.4");
    // Dependency versions must survive the rewrite untouched.
    let text = std::fs::read_to_string(&manifest).expect("read manifest");
    assert!(
        text.contains("csv = \"1.3\""),
        "dependencies changed: {text}"
    );
}

#[test]
fn bump_patch_dry_run_leaves_the_manifest_alone() {
    let (_dir, manifest) = manifest_dir();

    let output = run(&[
        "--bump-patch",
        "--dry-run",
        "--manifest",
        manifest.to_str().unwrap(),
    ]);

    assert!(output.status.success(), "{}", combined(&output));
    assert_eq!(stdout(&output), "1.2.4");
    assert_eq!(version_in(&manifest), "1.2.3");
}

#[test]
fn bump_patch_rejects_a_non_semver_version() {
    let (dir, manifest) = manifest_dir();
    std::fs::write(&manifest, "[package]\nversion = \"nightly\"\n").expect("write manifest");

    let output = run(&["--bump-patch", "--manifest", manifest.to_str().unwrap()]);

    assert!(
        !output.status.success(),
        "a non-semver version must fail loudly: {}",
        combined(&output)
    );
    drop(dir);
}

#[test]
fn already_bumped_is_false_when_the_branch_matches_the_base() {
    let (dir, manifest) = git_repo();

    let output = run(&[
        "--already-bumped",
        "--manifest",
        manifest.to_str().unwrap(),
        "--repo",
        dir.path().to_str().unwrap(),
        "--base-ref",
        "main",
    ]);

    assert!(
        !output.status.success(),
        "an unbumped branch must report 'not bumped': {}",
        combined(&output)
    );
}

#[test]
fn already_bumped_is_true_when_the_branch_moved_the_version() {
    let (dir, manifest) = git_repo();
    run(&["--bump-patch", "--manifest", manifest.to_str().unwrap()]);

    let output = run(&[
        "--already-bumped",
        "--manifest",
        manifest.to_str().unwrap(),
        "--repo",
        dir.path().to_str().unwrap(),
        "--base-ref",
        "main",
    ]);

    assert!(
        output.status.success(),
        "a branch-side bump must be detected: {}",
        combined(&output)
    );
}

#[test]
fn run_bumps_once_and_then_skips() {
    let (dir, manifest) = git_repo();
    let args = [
        "--run",
        "--manifest",
        manifest.to_str().unwrap(),
        "--repo",
        dir.path().to_str().unwrap(),
        "--base-ref",
        "main",
    ];

    let first = run(&args);
    assert!(first.status.success(), "{}", combined(&first));
    assert!(
        stdout(&first).starts_with("bumped:"),
        "first run must bump, got: {}",
        stdout(&first)
    );
    assert_eq!(version_in(&manifest), "1.2.4");

    // Re-running CI on the same branch must not ratchet the version again.
    let second = run(&args);
    assert!(second.status.success(), "{}", combined(&second));
    assert!(
        stdout(&second).starts_with("skip:"),
        "second run must skip, got: {}",
        stdout(&second)
    );
    assert_eq!(version_in(&manifest), "1.2.4");
}

#[test]
fn run_bumps_when_the_base_ref_is_unreachable() {
    let (dir, manifest) = git_repo();

    let check = run(&[
        "--already-bumped",
        "--manifest",
        manifest.to_str().unwrap(),
        "--repo",
        dir.path().to_str().unwrap(),
        "--base-ref",
        "origin/does-not-exist",
    ]);
    assert_eq!(check.status.code(), Some(1), "{}", combined(&check));
    assert_eq!(combined(&check), "");
    assert_eq!(version_in(&manifest), "1.2.3");

    let output = run(&[
        "--run",
        "--manifest",
        manifest.to_str().unwrap(),
        "--repo",
        dir.path().to_str().unwrap(),
        "--base-ref",
        "origin/does-not-exist",
    ]);

    assert!(output.status.success(), "{}", combined(&output));
    assert!(
        stdout(&output).starts_with("bumped:"),
        "an unknown base ref must stay conservative and bump, got: {}",
        stdout(&output)
    );
    assert_eq!(version_in(&manifest), "1.2.4");
}

#[test]
fn an_unknown_option_is_a_usage_error() {
    let output = run(&["--get-version", "--wat"]);

    assert_eq!(
        output.status.code(),
        Some(2),
        "unknown options must exit 2: {}",
        combined(&output)
    );
}

#[test]
fn a_missing_mode_is_a_usage_error() {
    let output = run(&["--manifest", "Cargo.toml"]);

    assert_eq!(
        output.status.code(),
        Some(2),
        "a missing mode must exit 2: {}",
        combined(&output)
    );
}

#[test]
fn the_repository_manifest_is_readable_by_default() {
    // The shipped defaults must point at this repository's own manifest, so a
    // bare `--get-version` from the repo root reports the real version.
    let output = Command::new("bash")
        .arg(script())
        .arg("--get-version")
        .current_dir(env!("CARGO_MANIFEST_DIR"))
        .output()
        .expect("run version-increment.sh");

    assert!(output.status.success(), "{}", combined(&output));
    assert_eq!(stdout(&output), env!("CARGO_PKG_VERSION"));
}

#[test]
fn both_modes_order_branch_versions_against_the_base() {
    for (current, base, expected) in [
        ("0.1.74", "0.1.75", "0.1.76"),
        ("0.1.75", "0.1.75", "0.1.76"),
        ("0.1.76", "0.1.75", "0.1.76"),
        ("1.1.153", "1.1.154", "1.1.155"),
        ("1.2.9", "1.2.10", "1.2.11"),
        ("1.2.10", "1.2.9", "1.2.10"),
        ("1.9.99", "1.10.0", "1.10.1"),
        ("1.10.0", "1.9.99", "1.10.0"),
        ("2.99.99", "10.0.0", "10.0.1"),
        ("10.0.0", "2.99.99", "10.0.0"),
    ] {
        let (dir, manifest) = git_repo_with_version(base);
        let branch_contents = MANIFEST.replacen("1.2.3", current, 1);
        std::fs::write(&manifest, &branch_contents).expect("write branch manifest");
        let options = [
            "--manifest",
            manifest.to_str().unwrap(),
            "--repo",
            dir.path().to_str().unwrap(),
            "--base-ref",
            "main",
        ];
        let check_args = [&["--already-bumped"], options.as_slice()].concat();
        let run_args = [&["--run"], options.as_slice()].concat();
        let already_ahead = current == expected;

        let check = run(&check_args);
        assert_eq!(
            check.status.code(),
            Some(if already_ahead { 0 } else { 1 }),
            "branch={current}, base={base}: {}",
            combined(&check)
        );
        assert_eq!(combined(&check), "");
        assert_eq!(std::fs::read_to_string(&manifest).unwrap(), branch_contents);

        let first = run(&run_args);
        assert_eq!(first.status.code(), Some(0), "{}", combined(&first));
        let skip_message =
            format!("skip: version already bumped on branch (base={base}, branch={expected})");
        assert_eq!(
            stdout(&first),
            if already_ahead {
                skip_message.clone()
            } else {
                format!("bumped: {current} -> {expected}")
            }
        );
        assert_eq!(first.stderr, b"");
        let expected_contents = MANIFEST.replacen("1.2.3", expected, 1);
        assert_eq!(
            std::fs::read_to_string(&manifest).unwrap(),
            expected_contents
        );

        let second = run(&run_args);
        assert_eq!(second.status.code(), Some(0), "{}", combined(&second));
        assert_eq!(stdout(&second), skip_message);
        assert_eq!(second.stderr, b"");
        assert_eq!(
            std::fs::read_to_string(&manifest).unwrap(),
            expected_contents
        );
        let check_after = run(&check_args);
        assert_eq!(
            check_after.status.code(),
            Some(0),
            "{}",
            combined(&check_after)
        );
        assert_eq!(combined(&check_after), "");
    }
}

#[test]
fn run_raises_a_behind_version_above_main() {
    let (dir, manifest) = git_repo_with_version("0.1.75");
    std::fs::write(&manifest, MANIFEST.replacen("1.2.3", "0.1.74", 1))
        .expect("write branch manifest");
    let output = run(&[
        "--run",
        "--manifest",
        manifest.to_str().unwrap(),
        "--repo",
        dir.path().to_str().unwrap(),
        "--base-ref",
        "main",
    ]);
    assert_eq!(output.status.code(), Some(0), "{}", combined(&output));
    assert_eq!(stdout(&output), "bumped: 0.1.74 -> 0.1.76");
    assert_eq!(version_in(&manifest), "0.1.76");
}
