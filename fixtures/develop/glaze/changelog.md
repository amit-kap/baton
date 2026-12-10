# Changelog

## Unreleased
- **T13** `bug` Components that break in right-to-left (from doctors-template-website): the Switch thumb now travels the other way under `dir="rtl"`, the arrows of Breadcrumb, Pagination, Carousel, DataTable, DropdownMenu and ContextMenu mirror, and the Carousel buttons use logical insets. `e2e/rtl.spec.ts` checks the ten components the site uses.
- **T1** `chore` Set up the project: done before the move to this layout, with a Turborepo monorepo of React packages and apps and `npm run check:tokens && npm run check:catalog && npx turbo lint typecheck build` as the check.
