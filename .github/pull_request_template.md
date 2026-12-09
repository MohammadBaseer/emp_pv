## What and why

## Checks
- [ ] `pnpm run check` passes
- [ ] `pnpm run test:e2e` passes (needed for web or API changes)
- [ ] New tenant tables have row-level security and a cross-organization test
- [ ] New API routes are in `apps/api/tests/routes.manifest.json`, use `requireRole` and have a cross-organization test
- [ ] Anything that acts outside Uswah is a request a person approves
- [ ] `docs/status.md` and `CLAUDE.md` match the change; what was tried with a real service (and what was not) is written down with its date

## Deployment
Migrations or new settings:
