# Backlog

## Inbox

## Open items

## Parked
- **T2** `feat` Add tokens and a Theme tab
  (was L1) Design tokens of type color, radius, spacing, font and number, bound to any style field, edited in the Theme tab, and read and written by agents through MCP. Agents also read Duet's own theme this way; until then, mocks of Duet's UI use hard-coded values.
  Done when: a token bound to a style field shows its name there, and an agent reads and writes tokens through `get_tokens`, `create_tokens` and `set_tokens`.
- **T3** `feat` Add components and instances
  (was L2) Main components and linked instances with overrides.
  Done when: an instance stays linked to its main component and accepts an override.
- **T4** `feat` Export frames as React, sync repo
  (was L3) Whole frames as React files, and tokens synced with a project repo.
  Done when: a whole frame exports as a React file, and a token change reaches the linked repo.
- **T5** `feat` Add pen tool and vector editing
  (was L4) A pen tool, point editing and boolean operations.
  Done when: a path drawn with the pen tool can be edited by its points and combined with another path by a boolean operation.
- **T6** `feat` Add guides, PDF, comments and more
  (was L5) Guides, selection colors, video fills, rich text, PDF export and comments.
  Done when: each of the six extras works in the app and has a passing e2e test.
- **T7** `feat` Make Layout caption a type picker
  (was C20) The Layout section's `+` adds only flex. When Grid comes, the "Flex" caption becomes a type picker, so this belongs to the Grid item.
  Done when: the Layout section's caption lets me pick flex or grid.
- **T8** `feat` Add line height Auto for spans
  (was T4 of the old Text group) Line height Auto and the size scaling are for whole text nodes, and spans have no panel yet. This belongs to the rich text work in T6.
  Done when: a span has a panel where line height Auto and size scaling work.
