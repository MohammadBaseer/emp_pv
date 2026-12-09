# Real-time updates: keep polling, use server-sent events when needed, not Socket.IO

Status: accepted (9 December 2026). Refines 0002 (polling); does not replace it.

## Context
The web app learns about changes by asking the API: the workspace refreshes every 3 seconds (`apps/web/src/components/shell/WorkspaceGate.tsx`) and an open task refreshes its runs every 1.5 seconds (`KanbanPage.tsx`). The chat answer already streams to the browser as server-sent events (`?stream=1` in `apps/api/src/chat.ts`). The older design documents (`docs/07`, `08`, `10`, `11`, `12`) name Socket.IO, but it was never built.

Options considered:
1. **Keep polling.** Nothing new to run. Changes show up after a few seconds, and idle pages keep making requests.
2. **Socket.IO.** Instant two-way updates. It needs its own authentication against Better Auth sessions, a per-organization room check, sticky sessions or a shared adapter (normally Redis) once there is more than one API instance, websocket support in the Coolify proxy, and reconnect handling.
3. **Server-sent events (SSE) for a few events.** One-way, plain HTTP, reuses the session cookie and the existing `checkOrigin` and `requireUser` checks, no Redis on a single instance. The project already uses it for chat.

## Decision
- Keep polling as the default for all screens.
- Do not add Socket.IO. Nothing in the product needs the browser to send real-time messages to the server, which is its main advantage, and it adds a second tenant-isolation surface.
- If the delay becomes a problem, add SSE for run progress and new approvals only, as one endpoint under `/api/v1/orgs/:orgId/events`, behind `requireRole`, filtered by organization, with polling kept as the fallback.

## Consequences
- Updates can lag by up to 3 seconds, and open pages keep a steady request load.
- No new infrastructure or dependency.
- Revisit when any of these is true: more than one API instance runs (SSE then needs a shared notification, such as PostgreSQL `LISTEN/NOTIFY`, which we already have); the request load from polling is measurable; or a feature needs the browser to push live data (for example shared editing or typing indicators). Socket.IO becomes reasonable only in the last case.
- An SSE endpoint needs a cross-organization test (a user must never receive another organization's events) and an entry in `apps/api/tests/routes.manifest.json`.
