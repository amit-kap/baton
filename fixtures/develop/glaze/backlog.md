# Backlog

## Inbox
- **T3** `feat` Opaque hover for ListRow
  (from Duet) The hover of `ListRow` is translucent (`--hover-fill`), but Duet's panel rows need an opaque hover. This blocks Duet's swap to `ListRow` (Duet item F5). Detail in `docs/requests/duet.md`.
  Done when: `ListRow` can show an opaque hover and Duet's panel rows can use it.
- **T4** `feat` Spinner absent until delay passes
  (from Duet) `Spinner delayed` keeps the element mounted at opacity 0, but Duet needs the mark absent from the DOM until the delay passes (Duet item T6). Detail in `docs/requests/duet.md`.
  Done when: with `delayed`, the Spinner is not in the DOM until the delay has passed.
- **T5** `bug` Darker success and warning text in light Nova
  (from Baton) In light Nova, `--success` and `--warning` (so `status-done` and `status-attention`) fall under 4.5:1 as text on their own tinted pill, and Baton overrides them with darker values. Detail in `docs/requests/baton.md`.
  Done when: `--success` and `--warning` reach 4.5:1 as text on their tinted pill in light Nova.
- **T6** `bug` Add micro size to cn merge
  `cn` in `lib/utils.ts` knows the text sizes caption, body, title, heading and display but not `micro`, so `text-micro` is dropped when merged with a `text-<colour>` class. The key hint in `questionnaire.tsx` is affected. Found during F11.
  Done when: `cn` keeps `text-micro` when it is merged with a `text-<colour>` class.

## Open items

### M1 v1
Goal: A team restyles every component from one place and ships the result.
- **T2** `chore` Decide what Glaze 1.0 means
  The prd leaves open what has to be true to call Glaze 1.0, whether Studio's unused Advanced panel is part of 1.0, and which items become the first milestone. Until this is answered there are no other items under M1.
  Done when: the answers are written in `docs/prd.md` and the items for M1 are in this file.
  Question: What has to be true to call Glaze 1.0, is Studio's Advanced panel part of 1.0 or dropped, and which items should make up M1?

## Parked
- **T7** `feat` Grouped font family picker
  (was N1) (from Duet) A font family picker with titled groups, a virtualized list, and the current family centred on opening. Held until Amit has inspected it. Detail in `docs/requests/duet.md` N1.
  Done when: the component exists with a story and a showcase tile, and `Verify:` passes.
- **T8** `feat` Searchable icon picker grid
  (was N2) (from Duet) An icon picker: a searchable, virtualized grid of icons with arrow-key movement in two directions. Held until Amit has inspected it. Detail in `docs/requests/duet.md` N2.
  Done when: the component exists with a story and a showcase tile, and `Verify:` passes.
- **T9** `feat` Draggable row separator
  (was N3) (from Duet) A draggable horizontal line that sets the height of the area above it, without a panel group. Held until Amit has inspected it. Detail in `docs/requests/duet.md` N3.
  Done when: the component exists with a story and a showcase tile, and `Verify:` passes.
- **T10** `feat` Fill field for solid, gradient, image
  (was N4) (from Duet) One fill (solid, gradient or image) in a property row, with the kind chosen inside the popover. Held until Amit has inspected it. Detail in `docs/requests/duet.md` N4.
  Done when: the component exists with a story and a showcase tile, and `Verify:` passes.
- **T11** `feat` "Working now" live indicators
  (was N5) (from Baton) Live indicators beyond Spinner and StatusDot: a dot-matrix glyph, shimmer text, an orbiting ring and a striped progress segment. Held until Amit has inspected it. Detail in `docs/requests/baton.md` N5.
  Done when: the components exist with stories and showcase tiles, and `Verify:` passes.
- **T12** `feat` Small meter with threshold mark
  (was N6) (from Baton) A small percentage meter with a thin track and neutral fill, and a tick at a threshold. It replaces Baton's ring meter request. Held until Amit has inspected it. Detail in `docs/requests/baton.md` N6.
  Done when: the component exists with a story and a showcase tile, and `Verify:` passes.
