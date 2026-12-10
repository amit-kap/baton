# Changelog

## Unreleased
- **T27** `ux` Make Journey a Glaze theme: Journey's colours, fonts, radii and focus ring drive Glaze's tokens in `journey-glaze.css`.
- **T28** `bug` Check Glaze components right to left: the ten components the site uses were already clean; Glaze fixed switch, breadcrumb, pagination, menus and carousel (local Glaze commit, not released).
- **T29** `chore` Rebuild buttons, cards and navigation: Glaze button, badge, card and separator classes, `LinkButton`, and lucide icons.
- **T30** `chore` Rebuild the FAQ and the form: the FAQ is native `<details>` in Glaze's accordion style, and the form uses Glaze Field, Input and NativeSelect.
- **T31** `chore` Move the accessibility panel to Glaze: Glaze-styled buttons, and every setting reaches Glaze through its tokens.
- **T26** `chore` Add React and Glaze to the build: Astro with React and Tailwind 4 renders Glaze 0.6.0 as static HTML, no client JavaScript.
- **T24** `chore` Decide on the AI-made operating-room images: Amit chose to use all images; they fill the home hero, visit steps and location photo.
- **T9** `chore` Shorten the hero heading: only "אף אוזן גרון", no label line.
- **T10** `chore` Update the clinic address: מרכז רפואי רמת אביב, ברודצקי 40, מגדל קניון רמת אביב, קומה 3, with map and Waze.
- **T11** `chore` Update the phone number: 055-2636320 for calls and WhatsApp.
- **T12** `chore` Remove opening hours and reimbursement and insurance: hidden everywhere, the phone takes their place.
- **T13** `chore` Remove the license numbers: both are empty and hidden, with the register link.
- **T14** `feat` About page and doctor details from Ory's CV: masculine Hebrew, with "האני מאמין" and academic sections.
- **T15** `chore` Areas of care from the CV: the ten areas, linked to matching surgery or guide pages.
- **T16** `feat` Add the surgery pages: 7 pages at `/surgery/<slug>/`.
- **T17** `feat` Parent FAQ pages: 4 pages at `/guides/<slug>/` with the fixed closing block.
- **T18** `chore` Use Ory's own photos: 6 WebP photos with Ory's alt texts, no Unsplash left.
- **T19** `ux` Ory's logo in the header: transparent, on a white plate in high contrast.
- **T20** `chore` Fixed medical disclaimer: Ory's text in the footer.
- **T21** `feat` Make the site Hebrew only: no English pages, switch or hreflang; axe reports 0 violations on all 18 pages at 1280px and 375px.
- **T4** `feat` Customize the site for the current clinic: dropped, split into Ory's requests T9–T21.
- **T2** `feat` Show version and build: every page carries `<meta name="generator" content="Doctors template website 1.0 (build N)">`, with name and version from `concept.md` and the build from `git rev-list --count main`. Nothing visible on the clinic's pages.
- **T3** `chore` Choose the layout to finish: Journey is the only layout. Landing, Profile, Family and the showcase switcher were removed; axe reports 0 violations on all 12 pages.
- **T7** `chore` Make the layout count match everywhere: dropped, one layout is left.

## 1.0 (2026-12-10)
- **T1** `chore` Set up the project: done before the move to this layout, with Astro and `npm run check && npm run build` as the check.
