# Brief for an external security test

Give this to the person or company that tests Uswah. An external test has **not** been done yet; the internal review of 10 December 2026 does not replace it.

## The product in short
A multi-tenant web app. Organizations set up AI employees (a language model) that work on tasks and read from connected tools: Gmail, Calendar, Drive, Sheets, GitHub, GitLab, Slack, Linear, Notion, Facebook Pages, Instagram. Anything that would change something outside the app becomes a request that a person approves.

Web: Next.js. API: Express with Better Auth. Database: PostgreSQL with row-level security. The source is available to the tester.

## Where to test
A separate test deployment with its own database and made-up data, agreed in writing. **Not the live site.** Test accounts: two organizations, each with an owner, an admin, a member and a viewer, plus one platform admin. Connected tools use test accounts only.

## What matters most
1. **Between organizations:** reading or changing anything of another organization, through any id, search, export, notification or error message.
2. **Between roles:** a viewer or member doing what needs an admin or owner; reaching the platform admin area.
3. **Approvals:** causing an outside action without approval; making what is sent differ from what the approval card showed; having it done twice.
4. **Prompt injection:** text in an email, document, issue, comment or web page that makes an AI employee leak data, read what it should not, or draft a misleading request.
5. **Secrets:** getting a tool token, the server's keys or another person's session, from responses, logs, errors or the model.
6. **Sign-in:** invitations, password reset, email confirmation, two-factor, Google sign-in, the signed state of the tool sign-ins.
7. **Server-side request forgery:** the web page reader and anything that fetches an address.
8. The usual web risks (OWASP ASVS level 2): injection, cross-site scripting, request forgery, headers, rate limits, file parsing (PDF and Word from Drive).

## Known and accepted for now
- No script policy with a nonce in the Content Security Policy.
- Rate limits are per server process, not shared.
- No per-organization encryption keys.
- See `docs/18-remaining-work.md` for the rest of the security requirements that are not done.

## Rules
No denial-of-service or load beyond what is agreed, no social engineering of staff, no testing of the outside services themselves (Google, GitHub and the others). Stop and report at once if real personal data is seen.

## What to deliver
For each finding: severity, the exact steps to reproduce it, what it allows, and a suggested fix. A short summary. One retest after fixes.
