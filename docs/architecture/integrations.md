# Integrations

Tools: GitHub (issues, code), Slack, Linear, Notion, Gmail, Google Calendar, Google Drive, web pages, memory, subtasks.

- Settings and tokens are entered in the app by an admin and stored encrypted by the vault. No environment variables for tools.
- Google: one Google app (entered by a platform admin) and one connected Google account per employee. Gmail, Calendar and Drive share it. In Google's testing mode, accounts must be test users and refresh tokens expire after 7 days.
- Gmail sends only after approval; To, Cc and Bcc accept several addresses and are checked on the approval card.
- Drive reads Google Docs and Sheets, plain text, Word (.docx, first 4 MB) and PDF.
- What was tried with each real service, and when, is in `docs/status.md`.
