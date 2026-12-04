# 12 — Security, Scalability & Cost-Control Requirements

Requirement IDs (SEC-x) are testable acceptance criteria for Phase 9.

**State today:** these are requirements, not a description of what exists. In place: email and password login with 12-character passwords on invitations (SEC-1, partly), organization roles checked by the API, forced row-level security with cross-organization tests (SEC-11, SEC-12 for built routes), Zod validation, encrypted GitHub App keys, approval before outside actions, an admin audit log (SEC-32, platform admin actions only) and run limits and employee budgets (SEC-43, partly). Treat everything else as not done until verified.

## 1. Authentication
| ID | Requirement |
|---|---|
| SEC-1 | Passwords hashed with Argon2id (or scrypt via Better Auth); min length 12; breached-password check (k-anonymity HIBP). |
| SEC-2 | Sessions: opaque IDs in `HttpOnly; Secure; SameSite=Lax` cookies scoped to the parent domain; 30-day rolling, 12-hour idle timeout configurable per org; server-side revocation. |
| SEC-3 | CSRF: SameSite + double-submit token for state-changing requests from the browser. |
| SEC-4 | 2FA (TOTP + recovery codes); org setting to enforce. Passkeys later. |
| SEC-5 | Brute-force protection: per-IP and per-account rate limits, progressive delays, lockout notification email. |
| SEC-6 | Enterprise: SAML/OIDC SSO + SCIM (WorkOS), SSO-only enforcement. |
| SEC-7 | API keys: shown once, stored as SHA-256 hash with prefix, scoped, expirable, last-used tracked. |

## 2. Authorization (RBAC + policies)
| Role | Can |
|---|---|
| Owner | Everything incl. billing, AI policies, delete org |
| Admin | Members, integrations, hire/fire, approve JDs, destructive approvals, rollback, audit |
| Member | Create tasks, chat/call, edit drafts, toggle tool grants (if org allows), approve non-destructive actions |
| Viewer | Read-only |

- SEC-8: Permission checks live in a single `authorize(user, action, resource)` module used by every route; unit-tested matrix.
- SEC-9: Project-level access via teams (`project_access`); org admins see all.
- SEC-10: “Four-eyes” option: the requester of an action cannot approve it.

## 3. Organization-level data isolation
- SEC-11: Every tenant table has `organization_id` + **RLS enforced** (`FORCE ROW LEVEL SECURITY`); app DB role lacks `BYPASSRLS`.
- SEC-12: Automated test: for each endpoint, a user from org B receives 404 for org A resources (cross-tenant test suite in CI).
- SEC-13: Vector queries always include `organization_id` and `project_id` filters.
- SEC-14: Object storage keys prefixed by org; access only via short-lived presigned URLs.
- SEC-15: MCP sessions and sandbox VMs are never shared across orgs.

## 4. API security
- SEC-16: Zod validation on all inputs; reject unknown fields; size limits (JSON 1 MB, uploads via presigned only).
- SEC-17: Helmet headers, strict CORS (only app origin), CSP on the web app (no inline scripts except nonce’d).
- SEC-18: Webhooks verify provider signatures + timestamp tolerance; replay protection via `dedupe_key`.
- SEC-19: SSRF protection for custom MCP URLs, URL knowledge sources and agent HTTP tools: block private IP ranges, metadata endpoints, DNS-rebinding checks, egress via proxy.
- SEC-20: OWASP ASVS L2 as the checklist; dependency scanning (Dependabot/Snyk), SAST (CodeQL), secret scanning.

## 5. Encryption & secrets
- SEC-21: TLS 1.2+ everywhere; HSTS.
- SEC-22: At rest: managed Postgres/S3 encryption (AES-256).
- SEC-23: OAuth tokens & API secrets: **envelope encryption** (KMS data key per org, AES-256-GCM) in `integration_credentials`; decrypted only in the tool executor memory; never logged; key rotation supported.
- SEC-24: Application secrets in a secrets manager; no secrets in env files in repos.

## 6. AI employee permission management
- SEC-25: Tools available to a run = org connection scopes ∩ employee grant ∩ allowed_tools ∩ resource filters (enforced in policy engine, not prompt).
- SEC-26: Default approval rule for new grants = `writes`; destructive tools always require approval regardless of autonomy.
- SEC-27: Fired/paused employees cannot execute tools; grants revoked on fire.
- SEC-28: Delegation depth/fan-out limits; employees cannot grant themselves or others permissions.
- SEC-29: Prompt-injection controls: untrusted-content tagging, no automatic following of instructions found in tool output, outbound-recipient checks, approval for first contact with new external domains.
- SEC-30: Sandbox computers: unprivileged user, no host mounts, egress allowlist, per-session ephemeral disk (optional persistent home), auto-stop, recordings.
- SEC-31: Kill switch per project/org takes effect within 5 s (cancels queued jobs, signals running ones).

## 7. Audit logs
- SEC-32: Append-only `audit_logs` (DB role has INSERT only) for: auth events, membership/role changes, integration connect/disconnect, grant changes, hire/fire/pause, JD approvals, approvals decisions, rollbacks, API key events, kill switch, data exports.
- SEC-33: Agent tool calls recorded in `run_steps` with redacted payloads, linked to audit entries.
- SEC-34: Export (CSV/JSON), retention configurable (default 1 year; enterprise 7 years), optional streaming to SIEM.

## 8. Privacy & data governance
- SEC-35: PII redaction option for logs and LLM traces; provider zero-data-retention settings where available.
- SEC-36: Data retention policies per org (messages, recordings, run steps); hard delete jobs; DSAR export/delete per user.
- SEC-37: GDPR: DPA, sub-processor list, EU data residency option (EU region deployment) — relevant if targeting German SMEs (DATEV context in screenshot 1).
- SEC-38: Call recording consent notice before voice sessions; transcripts only by default, audio recording opt-in.

## 9. Rate limiting & abuse
- SEC-39: Redis sliding-window limits: per IP (auth endpoints), per user (API: 600 req/min), per org (runs started/min, concurrent runs, concurrent calls, concurrent computers by plan).
- SEC-40: Per-integration outbound rate limits respecting provider quotas (token-bucket per integration).
- SEC-41: Upload scanning (ClamAV) for knowledge/attachments.

## 10. Cost monitoring & AI usage limits
- SEC-42: Every LLM/STT/TTS/embedding/computer call writes a `usage_records` row with computed cost (price table versioned in DB).
- SEC-43: Budgets at org/project/employee level; alerts at 80 %/100 %; hard stop pauses new runs and ends calls gracefully with a spoken notice.
- SEC-44: Per-run caps: max tokens, max tool calls, max wall-clock, max delegation depth.
- SEC-45: Cost optimisation: prompt caching (stable prompt prefix), model routing (cheap model for extraction/classification, strong model for planning), summarization/compaction, embedding cache by checksum.
- SEC-46: Usage dashboard by employee, model, meter, day; anomaly alert when daily spend > 3× trailing average.

## 11. Error monitoring & observability
- SEC-47: Sentry on web/API/workers with release tags and source maps; PII scrubbing.
- SEC-48: OpenTelemetry traces with `org_id`, `run_id`, `employee_id` attributes; trace links from run timeline (admin).
- SEC-49: Dashboards & alerts: API error rate, p95 latency, queue depth/age per queue, stalled jobs, run failure rate, integration auth failures, voice latency, sandbox start failures, LLM provider errors.
- SEC-50: On-call runbooks for: LLM provider outage (failover), Redis outage (jobs pause, API degrade), integration provider outage.

## 12. Scalability & performance
| Area | Approach |
|---|---|
| Stateless tiers | Web, API, Socket.IO, workers horizontally scaled; autoscale workers on queue depth |
| Queues | Separate BullMQ queues: `interactive` (chat), `runs`, `memory`, `indexing`, `workflows`, `notifications`, `compensation`; priorities & concurrency per queue; per-org fairness (group limiter) so one tenant can’t starve others |
| Database | Connection pooling (PgBouncer); indexes per access pattern; partition `run_steps`, `messages`, `usage_records`, `audit_logs` by month at scale; read replica for analytics; HNSW indexes tuned (`ef_search`) |
| Realtime | Socket.IO Redis adapter; event payloads small (IDs + deltas), clients refetch details |
| Voice | Voice workers in regions close to users; LiveKit Cloud or self-hosted SFU cluster |
| Sandboxes | Separate cluster/provider; warm pool to cut start time; per-plan concurrency limits |
| Caching | Redis for org chart/presence, integration tool lists, permission lookups (short TTL, invalidated on change) |
| Load targets (v1) | 1k orgs, 10k employees, 2k concurrent runs, 200 concurrent calls, 300 concurrent computers |
