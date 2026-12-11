# Runbooks

What to do when something goes wrong in production. This is public: server addresses, passwords and keys are in Coolify and in the GitHub secrets, never here.

| Problem | Runbook |
|---|---|
| The site or the API does not answer | [site-down.md](site-down.md) |
| A deploy failed, or a new version broke something | [bad-deploy.md](bad-deploy.md) |
| Tasks stay "In progress" or runs keep failing | [runs-not-working.md](runs-not-working.md) |
| A password, key or token leaked, or an account or employee misbehaves | [security-incident.md](security-incident.md) |

Database backups and restoring are not set up yet (`docs/18-remaining-work.md`). Until they are, treat anything that deletes data as permanent.

After an incident, write down in `docs/status.md` what happened, the date and what was changed.
