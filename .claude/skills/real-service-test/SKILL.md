---
name: real-service-test
description: Try an integration against the real service and record the result. Use after a tool or integration changes.
---
1. Start `pnpm dev:api` and `pnpm dev`. Use a test account, never a customer's.
2. Connect the service in the app (settings are entered there, not in files). Do not read or print tokens.
3. Run the real path: a read, then an approved action. Check the result in the service itself.
4. List what was not tried (other accounts, edge cases, failures).
5. Write both lists with today's date in `docs/status.md`.
