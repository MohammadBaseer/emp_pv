---
name: release-verification
description: Verify a change is ready to merge and deploy. Use before a pull request is merged.
---
1. `pnpm run check` passes (lint, typecheck, harness checks, unit and API tests).
2. `pnpm run test:e2e` passes for any web or API change.
3. `docs/status.md` matches what was built, and says what was tried with a real service and when.
4. For auth, tools, approvals or database changes run the `security-reviewer` agent; for new routes, tools or dependencies run `architecture-reviewer`; run `test-reviewer` last.
5. Push, open the pull request, wait for CI. After merge, confirm the deploy log of `uswah-api` shows the migrations applied.
