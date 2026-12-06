---
title: Approvals
---

An employee never changes anything outside Uswah by itself. It **proposes**, and a person decides on the **Approvals** page.

![Approvals](img/approvals-page.jpg)

Each card shows the task, what is proposed, when it expires and its status: pending, approved, rejected or expired.

## Kinds of requests

| Request | Who may decide | What happens |
|---|---|---|
| Subtasks | member or above | Cards are created under the task. |
| Memory notes | member or above | Notes are saved to the employee (max 3 per run). |
| GitHub issue | admin or owner | An issue is created in the connected repository. |
| Pull request | admin or owner | A branch and pull request are created. |
| Slack message | admin or owner | The message is posted in an allowed channel (see "GitHub, Slack, Linear, Notion, Gmail and web pages"). |
| Linear issue | admin or owner | The issue is created in an allowed team, as the owner of the key (see "GitHub, Slack, Linear, Notion, Gmail and web pages"). |
| Notion page | admin or owner | The page is created under an allowed page or database (see "GitHub, Slack, Linear, Notion, Gmail and web pages"). |
| Email | admin or owner | The email is sent to one address from the project's Gmail account (see "GitHub, Slack, Linear, Notion, Gmail and web pages"). |

![Subtasks request](img/approval-subtasks.jpg)

You can **edit** a proposal before you approve it ("Approve edited").

![Memory request](img/approval-memory.jpg)

Notes that are already remembered are not asked for again.

![A GitHub issue](img/approval-github-issue.jpg)

Tick **let the employee continue** and one more run starts after approval (it counts in the usual limits). Every later run is told what was approved or rejected.

![After approval](img/approval-approved.jpg)

![A pull request, line by line](img/approval-pull-request.jpg)

Pull requests show the changes **line by line**. Up to 10 whole files; `.github/` is never written; a file that exists can be replaced only after it was read.

![Refused](img/approval-refused.jpg)

If a file changed on GitHub since the draft, approval is **refused** and the employee must draft again.

## Autonomy

With a level above **Suggest only**, subtasks and memory notes are saved without asking, recorded as approved and marked **saved without asking**. A note still waits if the run read an issue or a file, or if the memory is full. Outside actions always wait.

## Email notice, reminder, expiry

- When a run leaves a request waiting, everyone who may decide it gets **one email per run** (task, summary, link; not the proposed content). Viewers and disabled accounts get none. Each person can turn this off per organization with the box on the Approvals page.
- After `APPROVAL_REMIND_DAYS` (default 2) a **reminder** email is sent once.
- After `APPROVAL_EXPIRE_DAYS` (default 7) the request becomes **expired**. Nothing changes, the task goes to review, the next run is told, and an email says so. Setting a value to 0 turns the step off.
