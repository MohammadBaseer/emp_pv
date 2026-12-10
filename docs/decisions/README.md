# Decisions

Short records of choices that are costly to reverse. Add a new file (`NNNN-title.md`) when you change one; do not rewrite an old one, mark it superseded.
Format: Context, Decision, Consequences.

- 0001 PostgreSQL as the job queue
- 0002 Polling instead of Socket.IO
- 0003 Coolify instead of AWS and Terraform
- 0004 Tool settings are entered in the app, not in environment variables
- 0005 Gemini first, behind a small interface
- 0006 One Google account per employee (superseded by 0008)
- 0007 Real-time updates: keep polling, SSE if needed, not Socket.IO
- 0008 One integration hub
- 0009 Gmail, Calendar and Drive are connected separately
