---
paths:
  - "apps/api/src/**"
  - "apps/web/src/**"
  - "packages/db/**"
---
# Security rules

- Never read, print, log or commit secret files, keys, certificates, tokens or passwords. The repository is public.
- Error messages and logs must not contain secrets or other people's data.
- Check the role on the server for every action; the web app hiding a button is not a check.
- Every query is limited to the caller's organization (row-level security plus a filter).
- Sending, creating or changing anything outside Uswah needs an approval by a person.
- Run the `security-reviewer` agent before merging changes to auth, tools, approvals or the database.
