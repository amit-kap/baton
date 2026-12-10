# Baton

The develop process is in `../AGENTS.md`. Read it first.

Verify: `npm test && npm run build && cargo test --manifest-path src-tauri/Cargo.toml`

## Rules
1. For runner work, read `docs/runner-design.md` first.
2. Read `docs/DESIGN.md` before any UI change, and keep it current when the look changes.
3. Glaze is the UI library. Never edit Glaze from here; file a request in Glaze's backlog.
4. Baton edits other projects' `backlog.md` files: keep their exact format, never reorder or drop what it does not understand, and write atomically.
