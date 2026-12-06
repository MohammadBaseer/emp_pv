---
title: The team and hiring AI employees
---

## Your team

![An empty team page](img/team-empty.jpg)

The **Your team** page shows the people and AI employees of the project. At the start it is empty. Press **Hire** to add the first employee.

![The team with two employees](img/team.jpg)

Each card shows the employee's name, role and status. From a card you can open the profile, start a chat, or (in the demo) call.

![The employee list](img/employees-list.jpg)

**AI employees** lists everyone with their status (Draft, Pending approval, Active, Paused, Let go) and what they may use. When GitHub access is given, a small icon shows the level.

![The list with GitHub access](img/employees-list-github.jpg)

## Hiring step by step

Hiring is a six-step wizard. Nothing is hired until the last button is pressed.

![Step 1, choose a role](img/wizard-1-role.jpg)
1. **Role** – pick a template such as Fullstack Engineer or Customer Support Agent. The template pre-fills a job description.

![Step 2, name and identity](img/wizard-2-identity.jpg)
2. **Identity** – a name and a short title.

![Step 3, job description](img/wizard-3-job-description.jpg)
3. **Job description** – what the employee is for. It is the main instruction every run receives.

![Step 4, team and tools](img/wizard-4-team-tools.jpg)
4. **Team and tools** – who it works with and which tools it may use.

![Step 5, autonomy](img/wizard-5-autonomy.jpg)
5. **Autonomy** – how much it may do without asking. **Suggest only** asks a person for everything. Higher levels save subtasks and memory notes without asking (they are shown as "saved without asking"). Outside actions always need a person.

![Step 6, review](img/wizard-6-review.jpg)
6. **Review** – check everything and press **Hire**.

## The employee profile

![The profile](img/employee-profile.jpg)

The profile page has tabs: Overview, Memory, Job description, Tools, Chats, Computer, Tasks and Settings. The header shows the status, and you can **Pause**, **Resume** or **Let go** of the employee. Only active employees can be given new tasks.

## Job description

![The job description tab](img/employee-job-description.jpg)

A job description has **versions**. A new version is a draft; a person submits it and another action approves it. Only an approved version is used by runs.

![The Markdown editor](img/jd-editor.jpg)

Edit the text as Markdown and **Save draft**.

![Submitted for approval](img/jd-submitted.jpg)

After **Submit for approval**, an admin presses **Approve**.

![All job descriptions](img/job-descriptions.jpg)

**Job descriptions** lists every description of the project with its status and version. Note: the API allows hiring without an approved description (a known gap).

## Long-term memory

![Memory](img/employee-memory.jpg)

Notes the employee always remembers. A note can be **pinned** so it is never left out. At most 50 notes of 1,000 characters each. A run or chat reply receives all of them while they total 4,000 characters; beyond that, pinned notes plus the notes that best match the task (ranked by words, and by meaning if available), and a line says how many were kept but not shown.

![Adding a note](img/employee-memory-add.jpg)

Employees can also ask to remember something themselves; a person approves it (see "Approvals").

## Settings, chats, computer, tasks

![Settings](img/employee-settings.jpg)

**Settings** hold the autonomy level, model choice and the controls to pause or let go.

![Chats](img/employee-chat-history.jpg)

**Chats** shows your private conversation with the employee.

![Computer](img/employee-computer.jpg)

**Computer** is a placeholder for a future virtual desktop.

![Tasks](img/employee-tasks.jpg)

**Tasks** lists the employee's tasks.

![Tools](img/employee-tools.jpg)

**Tools** has the switch for web pages and the GitHub, Slack, Linear, Notion and Gmail access levels (see "GitHub, Slack, Linear, Notion, Gmail and web pages").
