# Backlog

## Inbox

## Open items
- **T22** `chore` Clinic email and accessibility contact
  `check:launch` still fails on the demo clinic email, the accessibility contact email and the site address. The contact phone is set to the clinic phone for now.
  Done when: `check:launch` reports no demo values.
  Question: Which email should the clinic and the accessibility contact use, and is Ory the accessibility contact?
- **T23** `chore` Review the remaining template texts with Ory
  The visit steps, the home FAQ, the clinic access details and some home section texts are still the template's generic copy, not Ory's.
  Done when: Ory confirms or replaces each of them.
- **T25** `chore` Get full-size photos 04 and 05
  Photos 04 (surgical team) and 05 (operating room) were not in Ory's zip. They are cut from `preview.jpg` at 318×211, so they look soft on large screens.
  Done when: the full-size files replace the crops in `public/images/`.

### M2 Built on Glaze
Goal: Every part of the site is built from Glaze components and themed through Glaze, and it is still static, accessible and right-to-left.
- **T32** `chore` Remove the old site styles
  Cut `base.css` and `themes.css` down to what Glaze does not cover: the Journey scroll effects, the page layout and the topic text.
  Done when: no CSS rule is left that no page uses.
- **T33** `chore` Check the whole site after the move
  axe on all 18 pages at 375px and 1280px, keyboard paths, right-to-left layout, and how much JavaScript each page sends. Record the move in `docs/decisions.md` and `docs/prd.md`.
  Done when: axe reports 0 violations everywhere and no page sends JavaScript it does not use.

### M3 Finished and customized
Goal: The Journey design is finished for Ory Madgar's clinic and the site goes live.
- **T8** `ux` Finish the Journey design
  Polish the Journey pages (home, about, services, appointment, accessibility, privacy) so the design is final.
  Done when: Amit approves every page at 375px and 1280px, and axe still reports 0 violations.
  Question: What in the current design is not finished yet?
- **T5** `chore` Deploy the finished site
  Put the finished site live.
  Done when: the site opens on its own address.
  Question: On which address does it go live?

### M4 Simple CMS
Goal: The clinic edits its own texts and photos in a very simple editor, without touching files.
- **T6** `feat` Add a very simple CMS
  (was M5) A very user-friendly way for the clinic to edit the site's content. Scope and timing are still open.
  Done when: a text change made in the CMS shows on the live site.
  Question: Status TBD. Which approach, and when does it start?

## Parked
