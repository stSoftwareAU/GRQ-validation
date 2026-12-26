//! Behaviour tests for the hand-over between the `bump` and `push` jobs of
//! `.github/workflows/version-bump.yml` (Issue #934).
//!
//! The `Collect the bump as a patch` step and the `Apply and commit the bump`
//! step are read out of the workflow file and run as `bash -c` scripts against a
//! throw-away seed repo and two clones, one per job: `bump` (the producer) and
//! `push` (the consumer). Each case asserts on the push clone's HEAD: a clean
//! bump lands as one commit touching only the listed files, and a patch that
//! strays outside BUMP_FILES is refused with HEAD unchanged. The push itself is
//! a separate step, `Push the bump`, which is not run here, so no test pushes.

use std::path::{Path, PathBuf};
use std::process::{Command, Output};

use tempfile::TempDir;

const WORKFLOW: &str = ".github/workflows/version-bump.yml";
const COLLECT_STEP: &str = "Collect the bump as a patch";
const APPLY_STEP: &str = "Apply and commit the bump";
const PATCH_NAME: &str = "version-bump.patch";

/// The seed commit: every file the bump may change, plus a file it may not.
const SEED_FILES: &[(&str, &str)] = &[
    ("docs/index.html", "<title>index v1</title>\n"),
    ("docs/sw.js", "const APP_VERSION = \"1.0.0\";\n"),
    ("docs/sw-register.js", "// register v1\n"),
    ("docs/trend.html", "<title>trend v1</title>\n"),
    (
        "Cargo.toml",
        "[package]\nname = \"fixture\"\nversion = \"1.0.0\"\n",
    ),
    ("Cargo.lock", "# lock v1\n"),
    ("README.md", "# readme v1\n"),
];

/// Stages a forged change in the bump clone, to be turned into a patch.
type Forge = fn(&Path);

/// Each forged patch: its label, the path the apply step must name, and how it
/// is staged in the bump clone.
const FORGED: &[(&str, &str, Forge)] = &[
    (
        "a README edit riding along with docs/sw.js",
        "README.md",
        forge_readme_with_sw,
    ),
    (
        "a path with a space made of two allowed names",
        "docs/index.html docs/sw.js",
        forge_spaced_name,
    ),
];

/// One TempDir holding a seed repo, and the two clones the workflow's jobs get:
/// `bump` (the producer) and `push` (the consumer).
struct Fixture {
    _dir: TempDir,
    bump: PathBuf,
    push: PathBuf,
    runner_temp: PathBuf,
    github_output: PathBuf,
}

fn workflow_text() -> String {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join(WORKFLOW);
    std::fs::read_to_string(&path)
        .unwrap_or_else(|error| panic!("read {}: {error}", path.display()))
}

fn indent_of(line: &str) -> usize {
    line.len() - line.trim_start().len()
}

/// The `run: |` script of the named step, dedented. It is the lines indented
/// deeper than the `run:` key, read from the step's `- name:` line onwards.
fn step_script(text: &str, step: &str) -> String {
    let lines: Vec<&str> = text.lines().collect();
    let name_line = format!("- name: {step}");
    let start = lines
        .iter()
        .position(|line| line.trim() == name_line)
        .unwrap_or_else(|| panic!("step '{step}' not found in {WORKFLOW}"));
    let run = lines[start..]
        .iter()
        .position(|line| line.trim() == "run: |")
        .map(|offset| start + offset)
        .unwrap_or_else(|| panic!("step '{step}' has no `run: |` in {WORKFLOW}"));
    let run_indent = indent_of(lines[run]);
    let body: Vec<&str> = lines[run + 1..]
        .iter()
        .take_while(|line| line.trim().is_empty() || indent_of(line) > run_indent)
        .copied()
        .collect();
    let depth = body
        .iter()
        .filter(|line| !line.trim().is_empty())
        .map(|line| indent_of(line))
        .min()
        .unwrap_or(0);
    let mut script = body
        .iter()
        .map(|line| {
            if line.len() >= depth {
                &line[depth..]
            } else {
                ""
            }
        })
        .collect::<Vec<_>>()
        .join("\n");
    script.push('\n');
    script
}

/// The BUMP_FILES value from the workflow-level env block.
fn bump_files(text: &str) -> String {
    text.lines()
        .find_map(|line| line.trim().strip_prefix("BUMP_FILES:"))
        .map(|value| value.trim().to_string())
        .unwrap_or_else(|| panic!("no BUMP_FILES: value in {WORKFLOW}"))
}

fn path_str(path: &Path) -> &str {
    path.to_str().expect("utf-8 path")
}

fn combined(output: &Output) -> String {
    let mut text = String::from_utf8_lossy(&output.stdout).into_owned();
    text.push_str(&String::from_utf8_lossy(&output.stderr));
    text
}

fn git_command(dir: &Path, args: &[&str]) -> Command {
    let mut command = Command::new("git");
    command
        .args(args)
        .current_dir(dir)
        .env("GIT_CONFIG_GLOBAL", "/dev/null")
        .env("GIT_CONFIG_NOSYSTEM", "1");
    command
}

/// Run git in `dir` and return its stdout, failing the test on a non-zero exit.
fn git(dir: &Path, args: &[&str]) -> String {
    let output = git_command(dir, args)
        .output()
        .unwrap_or_else(|error| panic!("git {args:?}: {error}"));
    assert!(
        output.status.success(),
        "git {args:?} failed in {}: {}",
        dir.display(),
        combined(&output)
    );
    String::from_utf8_lossy(&output.stdout).into_owned()
}

fn write(path: &Path, content: &str) {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).expect("create parent dir");
    }
    std::fs::write(path, content)
        .unwrap_or_else(|error| panic!("write {}: {error}", path.display()));
}

/// The commit HEAD points at in `repo`.
fn head(repo: &Path) -> String {
    git(repo, &["rev-parse", "HEAD"]).trim().to_string()
}

/// A seed repo with `feature` seeded from `seed_files`, cloned twice straight
/// from it: once as the `bump` job's checkout and once as the `push` job's. No
/// remote is pushed to, so the fixture needs no origin.
fn fixture(seed_files: &[(&str, &str)]) -> Fixture {
    let dir = TempDir::new().expect("temp dir");
    let root = dir.path().to_path_buf();
    let seed = root.join("seed");
    let bump = root.join("bump");
    let push = root.join("push");
    let runner_temp = root.join("runner-temp");
    std::fs::create_dir_all(&runner_temp).expect("runner temp");

    git(
        &root,
        &[
            "init",
            "--quiet",
            "--initial-branch=feature",
            path_str(&seed),
        ],
    );
    git(&seed, &["config", "user.name", "Seed"]);
    git(&seed, &["config", "user.email", "seed@example.com"]);
    for &(path, content) in seed_files {
        write(&seed.join(path), content);
        git(&seed, &["add", "--", path]);
    }
    git(&seed, &["commit", "--quiet", "-m", "seed"]);
    for clone in [&bump, &push] {
        git(
            &root,
            &[
                "clone",
                "--quiet",
                "--branch",
                "feature",
                path_str(&seed),
                path_str(clone),
            ],
        );
    }
    Fixture {
        _dir: dir,
        bump,
        push,
        runner_temp,
        github_output: root.join("github-output"),
    }
}

/// Run one of the workflow's `run:` steps in `clone`, as its job would.
fn run_step(text: &str, step: &str, clone: &Path, fixture: &Fixture) -> Output {
    Command::new("bash")
        .arg("-c")
        .arg(step_script(text, step))
        .current_dir(clone)
        .env("BUMP_FILES", bump_files(text))
        .env("RUNNER_TEMP", &fixture.runner_temp)
        .env("GITHUB_OUTPUT", &fixture.github_output)
        .env("GIT_CONFIG_GLOBAL", "/dev/null")
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .output()
        .unwrap_or_else(|error| panic!("run step '{step}': {error}"))
}

fn read_output(fixture: &Fixture) -> String {
    std::fs::read_to_string(&fixture.github_output).unwrap_or_default()
}

/// Put a patch where the push job's download-artifact step leaves it.
fn place_patch(fixture: &Fixture, patch: &str) {
    write(
        &fixture.runner_temp.join("version-bump").join(PATCH_NAME),
        patch,
    );
}

/// What download-artifact does: copy the uploaded patch to the push job's path.
fn download_patch(fixture: &Fixture) {
    let source = fixture.runner_temp.join(PATCH_NAME);
    let patch = std::fs::read_to_string(&source)
        .unwrap_or_else(|error| panic!("read {}: {error}", source.display()));
    place_patch(fixture, &patch);
}

/// A README edit riding along with an allowed docs/sw.js change.
fn forge_readme_with_sw(bump: &Path) {
    write(&bump.join("docs/sw.js"), "const APP_VERSION = \"9.9.9\";\n");
    write(&bump.join("README.md"), "# smuggled\n");
    git(bump, &["add", "--", "docs/sw.js", "README.md"]);
}

/// A file whose path is two allowed names joined by a space. A substring test
/// against BUMP_FILES would accept it; an exact per-line test must not.
fn forge_spaced_name(bump: &Path) {
    let path = "docs/index.html docs/sw.js";
    write(&bump.join(path), "smuggled\n");
    git(bump, &["add", "--", path]);
}

#[test]
fn a_bump_from_the_producer_lands_as_one_commit_of_the_listed_files() {
    let text = workflow_text();
    let fx = fixture(SEED_FILES);
    let before = head(&fx.push);
    write(
        &fx.bump.join("docs/sw.js"),
        "const APP_VERSION = \"1.0.1\";\n",
    );
    write(
        &fx.bump.join("Cargo.toml"),
        "[package]\nname = \"fixture\"\nversion = \"1.0.1\"\n",
    );
    // A stray edit outside BUMP_FILES must not reach the patch.
    write(&fx.bump.join("README.md"), "# readme v2\n");

    let collect = run_step(&text, COLLECT_STEP, &fx.bump, &fx);
    assert!(
        collect.status.success(),
        "collect step failed: {}",
        combined(&collect)
    );
    assert!(
        read_output(&fx).lines().any(|line| line == "changed=true"),
        "collect must report changed=true, got: {}",
        read_output(&fx)
    );
    assert!(
        fx.runner_temp.join(PATCH_NAME).is_file(),
        "collect must write the patch"
    );
    download_patch(&fx);

    let apply = run_step(&text, APPLY_STEP, &fx.push, &fx);
    assert!(
        apply.status.success(),
        "apply step failed: {}",
        combined(&apply)
    );
    let after = head(&fx.push);
    assert_ne!(before, after, "the push clone's HEAD must move");
    let range = format!("{before}..{after}");
    assert_eq!(
        git(&fx.push, &["rev-list", "--count", &range]).trim(),
        "1",
        "exactly one commit must land"
    );
    let changed = git(&fx.push, &["diff", "--name-only", &before, &after]);
    assert_eq!(
        changed.lines().collect::<Vec<_>>(),
        ["Cargo.toml", "docs/sw.js"],
        "only the listed files may change"
    );
    assert_eq!(
        git(&fx.push, &["show", &format!("{after}:docs/sw.js")]),
        "const APP_VERSION = \"1.0.1\";\n"
    );
}

#[test]
fn nothing_to_bump_writes_changed_false_and_no_patch() {
    let text = workflow_text();
    let fx = fixture(SEED_FILES);

    let collect = run_step(&text, COLLECT_STEP, &fx.bump, &fx);

    assert!(
        collect.status.success(),
        "collect step failed: {}",
        combined(&collect)
    );
    assert!(
        read_output(&fx).lines().any(|line| line == "changed=false"),
        "collect must report changed=false, got: {}",
        read_output(&fx)
    );
    assert!(
        !fx.runner_temp.join(PATCH_NAME).exists(),
        "no patch may be written when nothing changed"
    );
}

#[test]
fn forged_patches_outside_bump_files_are_refused() {
    let text = workflow_text();
    for &(label, offending, forge) in FORGED {
        let fx = fixture(SEED_FILES);
        let before = head(&fx.push);
        forge(&fx.bump);
        let patch = git(&fx.bump, &["diff", "--cached"]);
        place_patch(&fx, &patch);

        let apply = run_step(&text, APPLY_STEP, &fx.push, &fx);
        let out = combined(&apply);

        assert!(
            !apply.status.success(),
            "{label}: the apply step must fail: {out}"
        );
        assert!(
            out.contains(offending) && out.contains("outside BUMP_FILES"),
            "{label}: the error must name '{offending}' and BUMP_FILES: {out}"
        );
        assert_eq!(head(&fx.push), before, "{label}: HEAD must not move");
    }
}

#[test]
fn a_rename_whose_source_is_outside_bump_files_is_refused() {
    let text = workflow_text();
    // The head has no docs/trend.html, so the rename is what creates it.
    let seed: Vec<(&str, &str)> = SEED_FILES
        .iter()
        .copied()
        .filter(|(path, _)| *path != "docs/trend.html")
        .collect();
    let fx = fixture(&seed);
    let before = head(&fx.push);
    git(&fx.bump, &["mv", "README.md", "docs/trend.html"]);
    let patch = git(&fx.bump, &["diff", "--cached", "-M"]);
    assert!(
        patch.contains("rename from README.md"),
        "control: the forged patch must be a rename, got: {patch}"
    );
    place_patch(&fx, &patch);

    let apply = run_step(&text, APPLY_STEP, &fx.push, &fx);
    let out = combined(&apply);

    assert!(
        !apply.status.success(),
        "the apply step must refuse the rename: {out}"
    );
    assert!(
        out.contains("README.md") && out.contains("outside BUMP_FILES"),
        "the error must name the rename source: {out}"
    );
    assert_eq!(head(&fx.push), before, "HEAD must not move");
}
