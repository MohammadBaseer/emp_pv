---
name: new-api-route
description: Add an API route to apps/api the way the project requires. Use when asked to add or change an endpoint.
---
1. Add the route to `apps/api/src/routes/<area>.routes.ts` and its handler to `apps/api/src/controllers/<area>.controller.ts`; queries go in `apps/api/src/models/<area>.model.ts` and business logic in `apps/api/src/services/<area>.service.ts`. Mount a new area in `apps/api/src/app.ts`. If its first path segment is new, add it to the mount regex in `app.ts`.
2. Guard it with `requireRole`, validate body, params and query with Zod, and run queries in `withOrg` with an organization filter.
3. Return errors in the shared shape (`{ error: { code, message, requestId } }`).
4. Add a test in `apps/api/tests/`: success, wrong role, and a user from another organization getting 404 or 403.
5. Regenerate the manifest: `UPDATE_ROUTES=1 pnpm --filter @uswah/api exec vitest run tests/route-inventory.test.ts`, and review the diff.
6. Run `pnpm run check`, then update `docs/status.md`.
