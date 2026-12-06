---
title: GitHub and web pages
---

![Tools page](img/tools-page.jpg)

The **Tools** page lists connections. Slack, Gmail, Notion and Linear are shown for the future but are not connected.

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

## Web pages for employees

![The web switch](img/employee-tools-web.jpg)

On the Tools tab of an employee, the **Web pages** switch lets it read public pages with `read_web_page` (12,000 characters per page, max 6 rounds). Only **addresses written by people** (the task, its comments, the notes and documents given, the job description) are allowed, so a page cannot send the employee to another address and carry private text out. Other addresses are refused. Reading changes nothing, so nothing needs approval. Each page read is listed on the run.
