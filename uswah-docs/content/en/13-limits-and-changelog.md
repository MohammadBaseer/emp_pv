---
title: Limits, known gaps and history
---

## Known gaps

- Approvals expire after the same number of days for the whole server.
- Only code access reads a selected branch; a pull request replaces whole files and cannot delete or rename.
- GitHub webhooks are not received.
- No drag reordering inside a Kanban column.
- Hiring is allowed without an approved job description.
- A hire that fails partway can leave a draft behind.

## Not built yet

Slack, Linear and Notion sign-in with a window instead of a pasted token; changing existing Notion pages; Gmail replies in a thread, attachments, several recipients and other mail accounts; Slack threads and replies; Linear comments and changing existing issues; organization-wide activity; rollback; calls and group chat; scanned PDFs; script-built web pages; scheduled page refresh; Google sign-in and 2FA; required email verification; production deployment and billing.

## History of main additions

| PR | Added |
|---|---|
| #25 | Name Uswah, `@uswah/*` packages |
| #26 | Activity feed |
| #27 | Knowledge documents |
| #28–29 | Chat and chat-to-task |
| #30–31 | Evals (terminal and admin page) |
| #33 | Kill switch |
| #34 | Approval autonomy levels |
| #35–36 | Approval emails and opt-out |
| #37–38 | PDF and web page documents |
| #39 | Document search for runs |
| #40 | Memory search |
| #41–42 | Approval reminder and expiry |
| #43 | Search by meaning |
| #44 | Knowledge search box |
| #45 | Web pages for employees |
| #46–47 | This manual and its CI check |
| #48 | Slack tool: read channels, draft messages, post after approval |
| #50 | Linear tool: read open issues, draft issues, create after approval |
| #51 | Notion tool: read pages and databases, draft pages, create after approval |
| Gmail | Gmail tool: sign in with Google, read emails, draft emails, send after approval |
