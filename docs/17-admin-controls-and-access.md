# 17 — Admin Controls, User Management and Access Rules

This document adds what the original blueprint did not cover: **who controls what**, how customers get access, and the rules (conditions) the platform enforces. It extends [03 — features](03-feature-list-and-functional-requirements.md) and [12 — security](12-security-requirements.md).

Status legend: ✅ built · 🟡 next · ⬜ later.

---

## 1. Two levels of administration

| Level | Who | Controls | Where |
|---|---|---|---|
| **Platform admin** | You (the company running Uswah) | All customers, all users, plans and limits, terms, AI and integration policies, platform settings | `/admin` |
| **Organization admin** | Each customer's owners and admins | Their own members, projects, AI employees, tools, budgets, security settings | Members page and organization settings inside the app |

Platform admins **do not** become members of customer organizations and do not see customer work by default (see §6.4, support access).

## 2. Onboarding: hybrid (decided)

| Phase | How people get in | Switch |
|---|---|---|
| **Phase 1 — invite-only (now)** | Platform admin creates a customer organization and invites its owner. Owners and admins invite their own team. Public sign-up is closed. | `SIGNUP_MODE=invite_only` (default) ✅ |
| **Phase 2 — open sign-up** | Anyone signs up, creates an organization, starts a trial. Requires email verification, billing, plan limits and terms acceptance first. | `SIGNUP_MODE=open` ✅ switch exists; prerequisites 🟡⬜ |

Invitation rules (✅ built):
- Link token: 32 random bytes; only its SHA-256 hash is stored. The link is shown once.
- Valid for **7 days**, **single use**, can be **withdrawn**; inviting the same email again replaces the old link.
- Only **admins and owners** invite; only **owners** invite owners.
- An existing account must **sign in as the invited email** to accept; a new person sets name and password (≥ 12 characters).
- Invitations are emailed through Gmail when it is configured (✅, not yet tried with a real account); the link is always shown so it can be copied. 🟡 A production email service.

### Decided on 4 December 2026 (invitations by email are built; support access is not)
- Platform admins manage accounts, organizations and project lists. Opening a customer's work needs support access that the customer's owner grants: time-limited and logged (§5.5).
- A platform admin can invite by email only. The invited person names their organization when registering and becomes its owner.
- Inviting an email that already has an account gives that person an additional organization after they sign in.

## 3. Platform admin panel (`/admin`)

### 3.1 Customers (organizations)
| Control | Status |
|---|---|
| List all organizations with plan, member count, pending invitations, created date | ✅ |
| Create organization for a customer + owner invitation | ✅ |
| Invite a person by email to start their own organization; list, search, filter by status, resend, revoke | ✅ |
| Organization detail page: members, projects, AI employees, usage, invoices, audit trail | 🟡 members, project names and open invitations; no employees, usage or invoices |
| Change plan, trial end date, and per-organization limit overrides | 🟡 |
| Resend or withdraw the owner invitation; invite an additional owner | 🟡 resend and withdraw ✅; no additional owner |
| **Suspend / reactivate** organization (see §5.3 for effects) | ✅ |
| Delete organization (30-day grace period, then permanent; export first) | ⬜ |
| Search and filter (name, plan, status, created, spend) | 🟡 name and status, with pages |

### 3.2 Users (all people on the platform)
| Control | Status |
|---|---|
| Search users by email/name; see their organizations and roles, last sign-in, 2FA status | 🟡 search and organization count only |
| **Disable / enable** an account (blocks sign-in everywhere, ends all sessions) | ✅ |
| **Sign out everywhere** (revoke all sessions) | 🟡 only as part of disabling |
| Send a password-reset link (admins never see or set passwords) | 🟡 (needs email) |
| Remove a user from an organization (e.g. on a customer's request) | 🟡 |
| Delete a user and their personal data (GDPR request); organization data stays with the organization | ⬜ |
| Sign-in history (time, IP, device) per user | ⬜ |

### 3.3 Plans, limits and usage
| Control | Status |
|---|---|
| Plan catalogue: AI employees per organization, projects, members, monthly AI credit, voice minutes, computer hours, integrations | ⬜ |
| Per-organization overrides of any limit | ⬜ |
| Usage and cost per organization (LLM tokens, voice, computers) vs. what they pay → margin | ⬜ |
| Alerts: organization near limit, unusual spend spike (> 3× daily average) | ⬜ |
| Billing (Stripe): subscriptions, invoices, failed payments → automatic grace period then suspension | ⬜ |

### 3.4 AI and integrations policy
| Control | Status |
|---|---|
| Allowed AI models per plan; default model | ⬜ |
| **Global kill switch** (stop every AI employee on the platform) and per-organization kill switch | ⬜ (per-project switch exists in the demo UI) |
| Integration catalogue: which apps / MCP servers customers may connect; block a misbehaving integration | ⬜ |
| Default approval rules for new AI employees (e.g. always ask before external actions on the trial plan) | ⬜ |

### 3.5 Terms, privacy and legal conditions
| Control | Status |
|---|---|
| Publish Terms of Service and Privacy Policy **versions** (text, date, version number) | ⬜ |
| Users must **accept the current terms** when they sign up or accept an invitation; acceptance is recorded (user, version, time, IP) | ⬜ |
| When terms change: users must re-accept at next sign-in (material change) or are notified (minor change) | ⬜ |
| Data Processing Agreement (DPA) acceptance per organization (business customers, GDPR) | ⬜ |
| Acceptable-use rules for AI employees (no spam, no illegal content) referenced in the terms | ⬜ |

### 3.6 Platform settings, security and audit
| Control | Status |
|---|---|
| Sign-up mode (invite-only / open) | ✅ env variable · 🟡 switch in the admin UI |
| "Request access" form + waitlist for invite-only phase | 🟡 |
| Platform admins managed in the database (add/remove, roles: super admin, support, billing) instead of `PLATFORM_ADMIN_EMAILS` | ✅ |
| Platform admins must use 2FA | 🟡 |
| **Admin audit log**: every admin action (who, what, which customer, when, IP), read-only, exportable | ✅ (no IP address or export yet) |
| System-wide announcement banner (maintenance, incidents) | ⬜ |

## 4. Organization admin controls (customer side)

| Area | Control | Status |
|---|---|---|
| Members | List members with roles | ✅ |
| | Invite (link), withdraw invitation, see pending invitations | ✅ |
| | **Change a member's role**, **remove a member**, leave | ✅ |
| | **Transfer ownership** | ✅ make someone else an owner, then change your own role (no separate action) |
| Roles | owner > admin > member > viewer (matrix in [12 §2](12-security-requirements.md)) | ✅ enforced in API |
| Projects | Create, rename, archive and restore (admin+) | ✅ |
| AI employees | Create, edit, pause, fire, rehire | ✅ |
| Budgets & usage | Per-employee monthly budgets, a daily run limit and a usage overview per organization; no organization budget | 🟡 partly |
| Security | Require 2FA for members, session length, allowed email domains for invitations | ⬜ |
| Audit log | Organization activity: member changes, role changes, tool grants, approvals | 🟡 member, project and name changes, with a screen for admins; tool grants and approvals not recorded |
| Data | Export all organization data; request deletion | ⬜ |
| Billing | Plan, invoices, payment method (owners only) | ⬜ |

## 5. Rules (conditions) the platform enforces

### 5.1 Accounts
1. Email must be verified before full access (when open sign-up starts; invitations count as verification of the invited address once emails are sent by the platform).
2. Passwords: at least 12 characters; checked against known-breached passwords.
3. 2FA required for platform admins, and for organization owners if the organization enables it.
4. Too many failed sign-ins → temporary lock and notification.
5. A disabled account cannot sign in and all its sessions end immediately. ✅

### 5.2 Organizations and roles
1. Every organization always has **at least one owner**; the last owner cannot leave, be removed or be demoted.
2. Only owners can make someone an owner, transfer ownership, change billing or delete the organization.
3. Admins cannot change an owner's role or remove an owner.
4. Every membership or role change is written to the audit log.
5. An invitation never grants more than the inviter's own role (owners → owner; admins → admin and below).

### 5.3 Suspension and deletion
| State | Effect |
|---|---|
| **Active** | Normal |
| **Suspended** (non-payment, abuse, customer request) | Members can sign in but see a notice; all AI employees paused; scheduled work stopped; integrations' tokens kept but unused; data kept; reactivation restores everything |
| **Pending deletion** | Like suspended, plus a countdown (30 days) and a final export link |
| **Deleted** | All organization data permanently removed (backups expire per retention policy) |

### 5.4 Usage and cost
1. Each plan has limits; reaching a limit blocks new work with a clear message, never silently.
2. AI budgets are hard stops (organization and employee); owners get alerts at 80 % and 100 %.
3. Trials have a credit cap and an end date; afterwards AI employees pause until a plan is chosen.

### 5.5 Platform admin conduct
1. Admins act through the admin panel only; no direct database edits in production.
2. Admins **cannot read customer conversations, memories or documents** by default.
3. **Support access**: the customer's owner grants time-limited access (e.g. 24 hours) for a support case; every action during that time is audited and visible to the customer.
4. All admin actions are audit-logged and the log cannot be edited.

Suspension as built (✅): members sign in and can read, with a notice; every change is refused; working and waiting AI runs are cancelled and are not restarted on reactivation. Invitations into a suspended organization cannot be accepted. The reason is visible to platform admins only.

Archived projects (✅): hidden from the project list; no new runs, and approvals can only be rejected; a project with a working run cannot be archived. Other edits through the API are not blocked yet.

Removing or demoting a member (✅) withdraws the open invitation links they may no longer create; removal also unassigns their tasks.

## 6. Data model additions

| Table / column | Purpose | Status |
|---|---|---|
| `invitations` (hashed token, role, expiry, accepted/revoked) | Invitations into an organization | ✅ |
| `platform_invitations` (email, hashed token, expiry, accepted/revoked, created organization) | Invitations to start an organization | ✅ |
| `audit_log` (append-only, per organization) | Member and project changes | ✅ |
| `platform_admins (user_id, role, created_by)` | Replace `PLATFORM_ADMIN_EMAILS` | ✅ |
| `users.disabled_at`, `users.disabled_reason` | Disable accounts | ✅ |
| `organizations.status`, `suspended_at`, `suspension_reason` | Suspension | ✅ (`pending_deletion` not built) |
| `admin_audit_log` (append-only) | Platform admin actions | ✅ |
| `plans`, `organization_limits` | Plans and overrides | ⬜ |
| `terms_versions`, `terms_acceptances` | Terms of service | ⬜ |
| `support_access_grants (organization_id, granted_by, expires_at)` | Support access | ⬜ |
| `access_requests` (name, email, company, status) | Waitlist / request access | 🟡 |

All customer tables keep `organization_id` + row-level security. Besides organizations, memberships and invitations, platform admins can read projects (migration 0041; the dashboard shows names, not contents). Platform-admin reads use the read-only `app.platform_admin` policy (✅); platform-admin **writes** to customer data go through dedicated, audited endpoints only.

## 7. API endpoints

✅ built in this phase:
```
PATCH  /api/v1/orgs/:orgId/members/:userId       { role } (admin+; anything about owners needs an owner)
DELETE /api/v1/orgs/:orgId/members/:userId       (admin+, or yourself to leave)
PATCH  /api/v1/orgs/:orgId/projects/:projectId   { name?, archived? } (admin+)
GET    /api/v1/admin/users                       ?q&before&limit (platform admin)
POST   /api/v1/admin/users/:id/disable · /enable { reason? } (platform admin; a super admin for other admins)
POST   /api/v1/admin/organizations/:id/suspend · /reactivate { reason? } (platform admin)
GET    /api/v1/admin/overview · /settings        (platform admin)
GET    /api/v1/admin/organizations               ?q&status&offset&limit → { data, total }
GET    /api/v1/admin/organizations/:id           members, project names, open invitations
POST   /api/v1/admin/organizations/:orgId/invitations/:id/resend · DELETE …/:id   (owner invitations only)
GET    /api/v1/admin/projects                    ?q&state&offset&limit
GET    /api/v1/admin/member-invitations          ?q&status&offset&limit
GET    /api/v1/admin/audit-log                   also ?q&action
GET    /api/v1/orgs/:orgId/overview              (viewer+)
PATCH  /api/v1/orgs/:orgId                       { name } (admin+)
GET    /api/v1/orgs/:orgId/audit-log             ?before&limit (admin+)
GET    /api/v1/auth-config                       → { signupMode }
GET    /api/v1/orgs/:orgId/members               (viewer+)
GET    /api/v1/orgs/:orgId/invitations           (admin+)
POST   /api/v1/orgs/:orgId/invitations           (admin+; owner role needs owner)
DELETE /api/v1/orgs/:orgId/invitations/:id       (admin+)
GET    /api/v1/invitations/:token                (public)
POST   /api/v1/invitations/:token/accept         (public; creates account or uses session)
GET    /api/v1/admin/organizations               (platform admin)
POST   /api/v1/admin/organizations               (platform admin)
GET    /api/v1/me                                → adds isPlatformAdmin
GET    /api/v1/admin/invitations                 ?status&q&before&limit (platform admin)
POST   /api/v1/admin/invitations                 { email } (platform admin)
POST   /api/v1/admin/invitations/:id/resend · DELETE /api/v1/admin/invitations/:id
POST   /api/v1/invitations/:token/accept         also takes { organizationName } for these
GET    /api/v1/admin/platform-admins             (platform admin)
POST   /api/v1/admin/platform-admins             { email, role } (super admin)
DELETE /api/v1/admin/platform-admins/:userId     (super admin)
GET    /api/v1/admin/audit-log                   ?organizationId&before&limit (platform admin)
```

🟡 next:
```
PATCH  /api/v1/admin/organizations/:id           { plan, trialEndsAt, limits }
POST   /api/v1/admin/users/:id/sign-out-everywhere
POST   /api/v1/access-requests                   (public, rate-limited)
```

## 8. Delivery phases

### Current plan: users and organizations (accepted 4 December 2026)
One pull request per step. Permissions are defined in code (no permission tables yet), `memberships` is the organization member table, and records are deactivated or archived rather than deleted.

| Step | Scope | State |
|---|---|---|
| 1 | Platform admins in the database, status fields, admin audit log, first dashboard | ✅ merged |
| 2 | Invite by email to start an organization | ✅ merged |
| 3 | Change roles, remove members, keep at least one owner, rename and archive projects | ✅ merged |
| 4 | Enforce suspension of users and organizations (sessions and AI runs) | ✅ merged |
| 5 | Full platform dashboard: users, invitations, organizations, projects, logs, search and pages, overview, settings (read-only) | ✅ merged |
| 6 | Customer dashboard: overview, organization name, history | ✅ merged |

### Longer-term phases

| Phase | Scope | Depends on |
|---|---|---|
| **A — Invite-only onboarding** ✅ | Sign-up switch, invitations, accept page, Members page (list + invite), platform admin: create customer + list | — |
| **B — Member and user management** 🟡 partly (`platform_admins` and audit log done) | Change role, remove member, transfer ownership, last-owner rule; admin users list, disable/enable, sign out everywhere; `platform_admins` table; admin audit log | A |
| **C — Email and access requests** 🟡 partly (Gmail invitations done) | Email service (invitations, password reset, verification); request-access form and waitlist review in admin | A |
| **D — Customer lifecycle** ⬜ | Organization detail page, suspend/reactivate, deletion with grace period, export | B |
| **E — Plans, limits, terms** ⬜ | Plan catalogue and overrides, limit enforcement, terms versions and acceptance, DPA | D |
| **F — Billing and open sign-up** ⬜ | Stripe, trials, failed-payment flow, usage dashboard and margins, then `SIGNUP_MODE=open` | C, E |
| **G — Support access and AI policy** ⬜ | Time-limited support access, global kill switch, model and integration allowlists | B |
