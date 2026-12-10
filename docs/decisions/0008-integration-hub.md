# One integration hub with a project account and per-employee access

Status: accepted (9 December 2026). Supersedes 0006 (one Google account per employee). How Google connects was changed by 0009.

## Context
Each service has its own tables, routes and screens, and Google needs an account per employee. Free accounts are hard to create in bulk, and the owner wants one place to manage all tools, including GitLab, Sheets, Facebook and Instagram.

## Decision
- One connection per project and service (`integrations`), and per-employee grants (`integration_grants`) with three levels: off, read, write. Writes are always requests a person approves; destructive ones need an admin.
- One Integration Tools page replaces the per-service pages.
- Adopt in phases with old tables kept and a per-project switch (see `docs/architecture/integration-hub.md`).

## Consequences
- Fewer accounts to create and keep valid; a single place to see and change access.
- Employees of a project share one mailbox and calendar, so "who did this" comes from approvals, not from the sender address.
- A real migration effort across seven services; old tables stay until a later decision.
- Meta and Google production access depend on outside reviews.
