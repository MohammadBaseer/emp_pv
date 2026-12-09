---
paths:
  - "**/tests/**"
  - "**/*.test.ts"
  - "**/*.spec.ts"
---
# Testing rules

- Unit and API tests: `pnpm run test:unit`. Browser tests: `pnpm run test:e2e`. Everything: `pnpm run check`, then `pnpm run test:e2e`.
- Tests that call a real service are manual and live in `apps/api/src/evals/`. Never call a real service from the normal suite.
- A fixed bug gets a test that fails without the fix.
- Fake the network with an injected `fetcher`, not by patching globals.
- A new API route needs a cross-organization test and an entry in `apps/api/tests/routes.manifest.json`.
