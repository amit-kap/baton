# Baton

> For me: a Mac app where each develop project's backlog is a board, and agents work through it on their own when I press Start.

The full guide, with how to use the app and how a project runs, is in `docs/guide.md`.

## Run

Needs Node 24 and Rust (stable).

```bash
npx tauri dev
```

To see only the UI in a browser, run `npm run dev` and open `http://localhost:1430`. Tests are `npm test` and `cargo test --manifest-path src-tauri/Cargo.toml`.

To test on a copy of the projects, never on a real project's `backlog.md`:

```bash
cp -R fixtures/projects /tmp/baton-projects && BATON_PROJECTS_ROOT=/tmp/baton-projects npx tauri dev
```

## Install

```bash
npm install
```

## Deploy

```bash
bash scripts/build.sh
```

The app lands in `src-tauri/target/release/bundle/macos/Baton.app`. Drag it to Applications.
