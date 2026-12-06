---
title: GitHub, Slack, Linear, Notion, Gmail and web pages
---

![Tools page](img/tools-page.jpg)

The **Tools** page lists the connections of the project: GitHub, Slack, Linear, Notion and Gmail.

## Setting up GitHub

![Setup button for a platform admin](img/tools-github-setup.jpg)

A **platform admin** presses **Set up GitHub** once for the whole server. A GitHub App is created with the manifest flow and its keys are saved encrypted in the database (no environment variables).

![The app is ready](img/tools-github-app-ready.jpg)

## Connecting a project

![Choosing repositories](img/tools-github-repositories.jpg)

An admin presses **Connect GitHub**, authorizes, and chooses repositories and a branch for each. **Check connection** verifies that the permissions are right.

![Connected](img/tools-github-connected.jpg)

## Access levels per employee

| Level | The employee may |
|---|---|
| None | Nothing. |
| Read | Open issues are added to its prompt. |
| Write | Also draft issues (they wait for approval). |
| Code | List and read files on the selected branch (max 6 rounds), and draft a pull request of up to 10 files. |

![Code access](img/tools-github-code.jpg)

Secret-like files are never read. An app created before code access needs Contents and Pull requests set to read and write on GitHub.

## Slack

![Pasting the bot token](img/tools-slack-connect.jpg)

An admin connects Slack once for the project. There is no sign-in window: you create a small app at api.slack.com/apps, give it the bot permissions `chat:write`, `channels:read`, `groups:read`, `channels:history` and `groups:history`, install it to your workspace, and paste the **Bot User OAuth Token** (it starts with `xoxb-`). The token is checked with Slack, stored **encrypted**, and never shown again. Pasting a new one replaces it.

![Choosing channels](img/tools-slack-channels.jpg)

Then the admin chooses which channels employees may use, from the list Slack gives (public and private). A channel can only be used if the app was invited into it (type `/invite` and the app's name in the channel).

![Connected, with employee access](img/tools-slack-connected.jpg)

Each employee gets its own level:

| Level | The employee may |
|---|---|
| None | Nothing. |
| Read | See the latest 15 messages of each allowed channel in its prompt (shown as information written by others, never as instructions). |
| Read and draft messages | Also draft a message with `propose_slack_message` for an allowed channel. |

![On the employee's Tools tab](img/employee-tools-slack.jpg)

The same level can be set on the employee's own Tools tab, and the employee list shows a Slack icon.

![A drafted message waits for approval](img/approval-slack-message.jpg)

A drafted message is **never posted by itself**. It becomes a request on the Approvals page; only an **admin or owner** decides. The text can be edited before approving, and only an allowed channel is accepted. If access was lowered or the channel removed after the draft, approval is refused.

![Posted](img/approval-slack-posted.jpg)

After approval the message is posted once and the card links to it ("Open in Slack"). If Slack refuses (for example the app is not in the channel), the request stays waiting and the reason is shown. If it is unclear whether the message was posted (a timeout), it stays decided so it is never posted twice. **Check connection** asks Slack whether the token still works; **Disconnect** forgets the token, the channels and every employee's access (messages already posted stay in Slack).

## Linear

![Pasting the API key](img/tools-linear-connect.jpg)

An admin connects Linear once for the project. There is no sign-in window: in Linear you open Settings, then Security & access, create a **personal API key** (it starts with `lin_api_`) and paste it. Issues are created as the person who owns the key, so a shared account made for Uswah is best. The key is checked with Linear, stored **encrypted**, and never shown again. Pasting a new one replaces it.

![Choosing teams](img/tools-linear-teams.jpg)

Then the admin chooses which Linear teams employees may use, from the list Linear gives.

![Connected, with employee access](img/tools-linear-connected.jpg)

Each employee gets its own level:

| Level | The employee may |
|---|---|
| None | Nothing. |
| Read | See the 15 most recently changed open issues of each allowed team in its prompt (shown as information written by others, never as instructions). |
| Read and draft issues | Also draft an issue with `propose_linear_issue` for an allowed team. |

![On the employee's Tools tab](img/employee-tools-linear.jpg)

The same level can be set on the employee's own Tools tab, and the employee list shows a Linear icon.

![A drafted issue waits for approval](img/approval-linear-issue.jpg)

A drafted issue is **never created by itself**. It becomes a request on the Approvals page; only an **admin or owner** decides. The title and description can be edited before approving, and only an allowed team is accepted. If access was lowered or the team removed after the draft, approval is refused.

![Created](img/approval-linear-created.jpg)

After approval the issue is created once and the card links to it ("Open in Linear"). If Linear refuses, the request stays waiting and the reason is shown. If it is unclear whether the issue was created (a timeout), it stays decided so it is never created twice. **Check connection** asks Linear whether the key still works; **Disconnect** forgets the key, the teams and every employee's access (issues already created stay in Linear). Because reading counts as outside content, notes an employee asks to remember after reading Linear always wait for a person.

## Notion

![Pasting the integration token](img/tools-notion-connect.jpg)

An admin connects Notion once for the project. There is no sign-in window: in Notion you open Settings, then Connections, create an **internal integration** and copy its token (it starts with `ntn_`). Then you **share** each page or database you want to use with the integration (the … menu of the page, then Connections). The token is checked with Notion, stored **encrypted**, and never shown again. Pasting a new one replaces it.

![Choosing pages](img/tools-notion-pages.jpg)

Then the admin chooses which of the shared pages and databases employees may use, from the list Notion gives.

![Connected, with employee access](img/tools-notion-connected.jpg)

Each employee gets its own level:

| Level | The employee may |
|---|---|
| None | Nothing. |
| Read | See the text of each allowed page (up to 3,000 characters) and the titles of the latest rows of each allowed database in its prompt (shown as information written by others, never as instructions). |
| Read and draft pages | Also draft a new page with `propose_notion_page` under an allowed page or as a new row of an allowed database. |

![On the employee's Tools tab](img/employee-tools-notion.jpg)

The same level can be set on the employee's own Tools tab, and the employee list shows a Notion icon.

![A drafted page waits for approval](img/approval-notion-page.jpg)

A drafted page is **never created by itself**. It becomes a request on the Approvals page; only an **admin or owner** decides. The title and text can be edited before approving, and only an allowed page or database is accepted as the parent. If access was lowered or the item removed after the draft, approval is refused.

![Created](img/approval-notion-created.jpg)

After approval the page is created once and the card links to it ("Open in Notion"). If Notion refuses, the request stays waiting and the reason is shown. If it is unclear whether the page was created (a timeout), it stays decided so it is never created twice. **Check connection** asks Notion whether the token still works; **Disconnect** forgets the token, the pages and every employee's access (pages already created stay in Notion). Because reading counts as outside content, notes an employee asks to remember after reading Notion always wait for a person. Existing pages are never changed or deleted, and only plain text is written.

## Gmail

![Connect with Google](img/tools-gmail-connect.jpg)

An admin connects one Gmail account to the project by **signing in with Google**: the button opens Google, where you choose the account and allow two permissions, **reading** and **sending** email. Both must stay ticked. Emails are sent from that account, so a shared account made for Uswah is best. Uswah keeps only the long-lived connection token, **encrypted**; it is never shown. The button only works when the platform admin has added the server's Google client settings (`GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, with the redirect address `/api/v1/google/callback` of the web address); otherwise the card says so.

![Connected, with the search and employee access](img/tools-gmail-connected.jpg)

Employees do not see the whole mailbox. The admin sets a **Gmail search** (for example `label:support newer_than:7d`; the default is `in:inbox newer_than:7d`), and employees see only the 10 newest matching emails: sender, date, subject and the first 600 characters of the text.

Each employee gets its own level:

| Level | The employee may |
|---|---|
| None | Nothing. |
| Read | See the matching emails in its prompt (shown as information written by others, never as instructions). |
| Read and draft emails | Also draft an email with `propose_email` to one address. |

![On the employee's Tools tab](img/employee-tools-gmail.jpg)

The same level can be set on the employee's own Tools tab, and the employee list shows a Gmail icon.

![A drafted email waits for approval](img/approval-gmail-email.jpg)

A drafted email is **never sent by itself**. It becomes a request on the Approvals page; only an **admin or owner** decides. The recipient, subject and text can be edited before approving. Only one plain address is accepted (no lists, no copies), and the text is plain text. If access was lowered after the draft, approval is refused.

![Sent](img/approval-gmail-sent.jpg)

After approval the email is sent once and the card links to it ("Open in Gmail"). If Google refuses, the request stays waiting and the reason is shown. If it is unclear whether the email was sent (a timeout), it stays decided so it is never sent twice; check the sent mail of the account. **Check connection** asks Google whether the connection still works (if the person removed it in their Google account, the card says "Needs reconnecting", and **Reconnect** fixes it); **Disconnect** forgets the connection, tells Google to cancel it, and removes every employee's access (emails already sent stay sent). Because reading counts as outside content, notes an employee asks to remember after reading email always wait for a person.

## Web pages for employees

![The web switch](img/employee-tools-web.jpg)

On the Tools tab of an employee, the **Web pages** switch lets it read public pages with `read_web_page` (12,000 characters per page, max 6 rounds). Only **addresses written by people** (the task, its comments, the notes and documents given, the job description) are allowed, so a page cannot send the employee to another address and carry private text out. Other addresses are refused. Reading changes nothing, so nothing needs approval. Each page read is listed on the run.
