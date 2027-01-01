#!/bin/bash
set -euo pipefail

output_dir="${1:?Usage: generate_coverage.sh OUTPUT_DIR}"
html="$output_dir/tarpaulin-report.html"
xml="$output_dir/cobertura.xml"

# Remove only the generated reports so an earlier run cannot satisfy validation.
rm -f -- "$html" "$xml"
cargo tarpaulin --locked --engine llvm --out Html Xml --output-dir "$output_dir"

# Tarpaulin embeds the current run's per-file statistics on the var data line.
if [ ! -s "$html" ] || ! grep -E '^[[:space:]]*var data = .*"coverable":[1-9]' "$html" > /dev/null; then
    echo "Missing or empty coverage data: $html" >&2
    exit 1
fi
if [ ! -s "$xml" ] || ! grep -E '<coverage[^>]*lines-valid="[1-9][0-9]*"' "$xml" > /dev/null || ! grep -F '<line number="' "$xml" > /dev/null; then
    echo "Missing or empty coverage data: $xml" >&2
    exit 1
fi

echo "Coverage reports generated: $html and $xml"
