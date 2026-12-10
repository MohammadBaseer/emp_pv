# Gmail, Calendar and Drive are connected separately

Status: accepted (10 December 2026). Replaces the "one Google connection per project" part of 0008; the rest of 0008 stands.

## Context
The first version of the hub had one "Google" card: one sign-in for Gmail, Calendar and Drive, with per-employee checkboxes. The owner wants to connect each on its own, to see and set up each one separately, and to be able to use different accounts.

## Decision
- `gmail`, `calendar` and `drive` are separate providers: their own row in `integrations`, their own sign-in asking only for their own scopes, and their own grant per employee. No schema change (`provider` is text).
- Disconnecting one service cancels the permission at Google only when no other service in the organization uses the same Google account, because Google cancels every permission of the app for that account at once.

## Consequences
- Up to three sign-ins instead of one; in return each service gets the least permission it needs and can be removed alone.
- Connections made with the single "Google" card are ignored; the admin connects each service again. That card never reached `main`.
- The same Google account used by two organizations is not detected (row-level security hides it): disconnecting in one can ask the other to reconnect.
