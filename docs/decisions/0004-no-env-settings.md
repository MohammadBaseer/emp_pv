# Tool settings are entered in the app

Status: accepted.

## Context
Per-environment variables for each integration do not scale to many organizations.

## Decision
Admins enter settings in the app; the vault stores them encrypted. Only platform secrets live in Coolify.

## Consequences
No new environment variables for tools. Setup needs a signed-in admin.
