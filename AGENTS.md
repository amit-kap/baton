# Baton: rules for agents

Verify: `npm test && npm run build && cargo test --manifest-path src-tauri/Cargo.toml`

Follows `~/Personal/Projects/_process/develop.md`.

Design: read `DESIGN.md` before any UI change, and keep it current when the look changes.

## Hard rules

1. For runner work, read `docs/runner-design.md` first.
2. Glaze is the UI library. Never edit Glaze from here; file a request in Glaze's backlog.
3. Baton edits other projects' `backlog.md` files: keep their exact format, never reorder or drop what it does not understand, and write atomically.
