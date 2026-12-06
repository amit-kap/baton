#!/usr/bin/env bash
# Build Baton.app with its build number (the commit count, same as Settings and
# concept.md) as CFBundleVersion. Baton's own rebuild runs this too (ship.rs).
set -euo pipefail
cd "$(dirname "$0")/.."
build=$(git rev-list --count HEAD)
npx tauri build --bundles app --config "{\"bundle\":{\"macOS\":{\"bundleVersion\":\"$build\"}}}" "$@"
