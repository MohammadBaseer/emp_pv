# Integrations

Tools: GitHub (issues, code), GitLab (read, issues), Facebook Pages and Instagram (read, post), Slack, Linear, Notion, Gmail, Google Calendar, Google Drive, Google Sheets, web pages, memory, subtasks.

- Settings and tokens are entered in the app by an admin and stored encrypted by the vault. No environment variables for tools.
- Google: one Google app (entered by a platform admin) and Gmail, Calendar, Drive and Sheets are each connected per project, with access given per employee (see `integration-hub.md`). In Google's testing mode, accounts must be test users and refresh tokens expire after 7 days.
- Gmail sends only after approval; To, Cc and Bcc accept several addresses and are checked on the approval card.
- Sheets reads and, after approval, writes one chosen spreadsheet per employee; cells are written as plain text, never as formulas.
- Drive reads Google Docs and Sheets, plain text, Word (.docx, first 4 MB) and PDF.
- What was tried with each real service, and when, is in `docs/status.md`.
