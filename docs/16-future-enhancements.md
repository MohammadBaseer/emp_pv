# 16 — Future Product Enhancement Roadmap

## v1.0 (≈ W18–W28) — “Complete team workspace”
- Workflow builder (triggers, steps, conditions, error policies, versions, run history).
- Rollback & compensating actions in the activity feed (pattern from the DATEV reference).
- Team calendar with Google Calendar sync; scheduled work visible.
- Feedback inbox with AI triage → tasks.
- More integrations: Sentry, Figma, Vercel, Google Drive, Google Calendar, custom MCP servers.
- Rehire, duplicate employees, performance tab, sprints UI, Slack-based approvals.
- Per-employee model selection & model routing policies.

## v1.1 (≈ W22–W32) — “Talk to your team, give them computers”
- Voice calls (1:1 and team calls), add participant by voice, call summaries, ticket button, screen share.
- Virtual computers: live view, Relay autonomous mode, take-over/hand-back, recordings, egress allowlist.
- Browser-only lightweight mode (Playwright) for cheaper web tasks.

## v1.2 — “Trust & scale”
- SSO/SAML, SCIM, audit export to SIEM, data residency (EU), BYO LLM keys, private model endpoints.
- Granular approval policies (amount thresholds, recipient domains, time windows).
- Four-eyes approvals; approval delegation while on vacation.
- Org-wide analytics: cost per outcome, cycle time, quality trends.

## v2 — “Learning organisation”
- **Self-improving roles:** the system proposes JD edits from repeated human corrections (human approves new version).
- **Playbooks/skills:** reusable procedures (step lists + tools) that any employee can learn; marketplace of role templates and playbooks.
- **Human + AI mixed teams:** human employees on the org chart, AI employees taking handoffs, shared on-call rotations.
- **Channels:** AI employees present in Slack/Teams/Email/WhatsApp as first-class participants; phone numbers for voice (inbound/outbound calls) — the masterclass series hints at phone-based AI teams.
- **Cross-project collaboration** and shared specialists (e.g. one Legal reviewer used by many projects).
- **Mobile app** for approvals, calls and quick briefs.
- **Desktop agent** (Mac/Windows) for local-app automation with user consent.

## v3 — “Platform”
- Public API & SDK to embed AI employees in other products; webhooks out.
- Partner integrations marketplace (verified MCP servers), revenue share.
- Vertical packs (e.g. German SME accounting with DATEV-style back-office agents, agency ops, e-commerce support).
- On-prem / VPC deployment for regulated customers.
- Outcome-based pricing (per resolved ticket, per merged PR).

## Ongoing tracks
- Eval suites expanded per role; red-team program for prompt injection.
- Cost optimisation (caching, smaller models for routine steps, batch APIs for offline work).
- Accessibility & internationalisation (DE/EN first given likely early market).
