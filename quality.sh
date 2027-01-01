#!/bin/bash
set -e

echo "🔍 Checking bash script syntax..."
find . -name "*.sh" -type f -exec bash -n {} \;

echo "🧹 Cleaning previous builds..."
cargo clean

echo "🪄 Auto-formatting code..."
cargo fmt --all

echo "🔍 Checking code formatting..."
cargo fmt --all -- --check

echo "🔧 Running linter..."
cargo clippy --locked --all-targets --all-features -- -D warnings -D clippy::uninlined_format_args

# Also run clippy on test files specifically
echo "🔍 Checking test files for clippy warnings..."
cargo clippy --locked --tests --all-features -- -D warnings -D clippy::uninlined_format_args

echo "✅ Running type checks..."
cargo check --locked --all-targets --all-features

echo "🧪 Running tests..."
cargo test --locked --all-targets --all-features --verbose

echo "🔒 Verifying the integration tests are hermetic..."
./scripts/check_hermetic_tests.sh

echo "📊 Running tests with coverage..."
# Use the LLVM 23-compatible parser, including on hosts with an older install.
if ! command -v cargo-tarpaulin &> /dev/null || [ "$(cargo-tarpaulin --version)" != "tarpaulin 0.39.0" ]; then
    echo "Installing cargo-tarpaulin 0.39.0..."
    cargo install cargo-tarpaulin --locked --version 0.39.0
fi

bash scripts/generate_coverage.sh .coverage || {
    echo "⚠️  Coverage generation failed, continuing..."
}

echo "🏗️ Building release version..."
cargo build --locked --release

echo "🔍 Running DenoJS tests..."
deno test --allow-read --allow-env --allow-write --allow-run=/bin/bash tests/*.ts

echo "📝 Formatting JS, HTML, and CSS files with deno fmt..."
deno fmt docs/*.js docs/*.html docs/*.css helpers/*.ts tests/*.ts

echo "🔍 Running Deno lint..."
deno lint helpers/*.ts tests/*.ts

echo "✅ Running Deno check..."
deno check helpers/*.ts tests/*.ts

echo "✅ Quality checks completed successfully!"
