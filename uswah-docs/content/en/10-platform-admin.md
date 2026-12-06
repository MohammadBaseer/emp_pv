---
title: Platform admin
---

For the people who run Uswah. Platform admins are listed in the `platform_admins` table; emails in `PLATFORM_ADMIN_EMAILS` are always **super admins**. They see project names only, never project content.

![Overview](img/admin-overview.jpg)

| Tab | Used for |
|---|---|
| Overview | Totals across the platform. |
| Customers | Create, open, suspend or reactivate organizations. |
| Projects | Names of projects. |
| Invitations | Invitations to start new organizations. |
| Users | List users and disable accounts. |
| Admins | Add or remove platform admins. |
| Audit log | Append-only record of admin actions. |
| Settings | Server settings. |
| Evals | Quality checks of the AI employees. |

![Customers](img/admin-customers.jpg)
![One organization](img/admin-organization-detail.jpg)
![Suspending](img/admin-suspend-confirm.jpg)

A suspended organization is read-only and runs nothing.

![Projects](img/admin-projects.jpg)
![Invitations](img/admin-invitations.jpg)
![Users](img/admin-users.jpg)
![Admins](img/admin-admins.jpg)
![Audit log](img/admin-audit-log.jpg)
![Settings](img/admin-settings.jpg)

## Evals

![Evals](img/admin-evals.jpg)

Eight cases run tasks through the real API and worker with the real model, judged by fixed checks. Platform admins read results; only a **super admin** starts a run, one at a time. A case the model never answered (for example, quota used) shows **not run**, not failed.

![Eval result](img/admin-evals-result.jpg)

The same cases run from the terminal: `pnpm --filter @uswah/api run eval [case…]`. They use the model quota, so they are not part of `check` or CI.
