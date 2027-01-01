# Coverage tool dependency lock

`Cargo.lock` belongs to cargo-tarpaulin **0.39.0**, not this repository's Rust
application. Both local quality and CI use `scripts/install_coverage_tool.sh`
to verify the published source archive, copy this lock into the extracted
source and install with `--locked --version 0.39.0`. The archive's SHA-256 is
`7f366c2c8574aa152ebfc913185b9246761d0ecd4ff1def99873899c62ec90af`, verified
against the [cargo-tarpaulin registry record](https://index.crates.io/ca/rg/cargo-tarpaulin).

On 2027-01-01, the published 0.39.0 archive's lock selected yanked
`pin-project-lite 0.2.18`. The only correction is the leaf dependency's version
and checksum, produced by:

```sh
cargo update --manifest-path <extracted-source>/Cargo.toml \
  -p pin-project-lite --precise 0.2.19
```

The [pin-project-lite registry record](https://index.crates.io/pi/n-/pin-project-lite)
lists 0.2.19 as non-yanked, published 2026-12-02T16:29:14Z, with checksum
`f120c8d5021b34abd2f2ffd7ee96687cbcd6c54a3e68d86b6169f4a5cd480ffe`.
All 243 registry packages in the corrected graph were checked against their
sparse-index records: matching checksums, non-yanked, and published more than
24 hours before selection. All other versions and checksums remain identical
to the verified published lock. This lock's SHA-256 is
`9a85f3a3521ffff52ea38343320cf3d1834bba0d7586056589a8966cd7576264`.

The installer stores a copy of this lock next to the installed binary as
`cargo-tarpaulin.lock`. A version match without a matching receipt triggers
replacement, including an existing stock 0.39.0 installation. CI caches both
files with the platform, tool version, and hash of the lockfile and installer
in the key; it cannot restore the previous published graph's binary.

When updating the tool, review the archive checksum and complete locked graph,
including release ages and yank status, then verify actual LLVM HTML/XML report
generation. Keep both callers on the shared installer.
