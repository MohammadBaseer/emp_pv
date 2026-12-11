# A secret leaked, or an account or employee misbehaves

## First, stop the damage
- An AI employee does something wrong: press "Stop all employees" in the project, then reject its waiting requests.
- A person's account is taken over: on `/admin`, disable the account. It signs the person out.
- A whole organization is abused: on `/admin`, suspend it. It becomes read-only and runs nothing.
- A connected service is at risk: disconnect it in the project's Integration Tools, then revoke access on the service's own side too.

## A secret leaked
Replace it at its source first, then in Uswah. Removing it from Git is not enough: the repository is public, so assume it was copied.

| Secret | Where to replace it |
|---|---|
| Model key | Google AI Studio, then Coolify (`GEMINI_API_KEY`) |
| Email password | The mail account, then Coolify (`EMAIL_PASS`) |
| Database password | PostgreSQL, then Coolify. For the restricted account use `db:app-password` |
| Coolify token | Coolify, then the GitHub secret `COOLIFY_TOKEN` |
| Google, Slack, Linear or Notion app secret, Sentry DSN | The service, then `/admin` |
| A project's token for a service | The service, then connect again in Integration Tools |
| `BETTER_AUTH_SECRET` | It signs sessions **and encrypts every saved token**. Changing it signs everyone out and makes all saved connections unreadable, so each has to be connected again. |

## Afterwards
1. Find out what was done with it: the organization's history, the admin audit log, run steps on tasks, and the service's own logs.
2. If personal data was reached, European customers have to be told, and in many cases the authority within 72 hours. Ask a lawyer.
3. Write down in `docs/status.md` what happened and what was changed, without any secret or personal data.
