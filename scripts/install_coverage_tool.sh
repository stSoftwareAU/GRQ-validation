#!/bin/bash
set -euo pipefail

script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
lockfile="$script_dir/coverage-tool/Cargo.lock"
install_root="${CARGO_HOME:-$HOME/.cargo}"
binary="$install_root/bin/cargo-tarpaulin"
receipt="$install_root/bin/cargo-tarpaulin.lock"

# The version alone cannot distinguish the published and corrected graphs.
if [ -x "$binary" ] && [ "$("$binary" --version)" = 'tarpaulin 0.39.0' ] && cmp -s "$lockfile" "$receipt"; then
    exit 0
fi

echo "Installing cargo-tarpaulin 0.39.0 with the reviewed coverage lockfile..."
work_dir="$(mktemp -d)"
trap 'rm -rf -- "$work_dir"' EXIT
curl --fail --location --silent --show-error --proto '=https' --tlsv1.2 \
    https://static.crates.io/crates/cargo-tarpaulin/cargo-tarpaulin-0.39.0.crate \
    --output "$work_dir/source.crate"
(
    cd -- "$work_dir"
    printf '%s  source.crate\n' '7f366c2c8574aa152ebfc913185b9246761d0ecd4ff1def99873899c62ec90af' | shasum -a 256 --check
)
tar -xzf "$work_dir/source.crate" -C "$work_dir"
cp -- "$lockfile" "$work_dir/cargo-tarpaulin-0.39.0/Cargo.lock"
# Invalidate the receipt before replacement so failures cannot certify a build.
rm -f -- "$receipt"
cargo install cargo-tarpaulin --path "$work_dir/cargo-tarpaulin-0.39.0" --locked --version 0.39.0 --root "$install_root" --force
cp -- "$lockfile" "$receipt"
