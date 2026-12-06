---
title: Overview
---

**Uswah** is a web application where a company hires **AI employees** and works with them like a team. A person writes a job description, hires an AI employee, gives it tasks on a board, and the employee works on them. Anything that changes something outside Uswah (a GitHub issue, a pull request) waits until a person approves it.

This manual describes every part of the product that exists today. Each section says **what it is**, **how it works** and **what it is used for**. The pictures are taken from a test workspace with made-up people, never from real data.

## The main ideas

| Idea | Meaning |
|---|---|
| Organization | A customer company. Everything it owns is separated from every other organization. |
| Project | A workspace inside an organization (for example "Customer Portal"). It has its own team, board, documents and tools. |
| AI employee | A worker with a name, a role, a job description, a memory and tools. |
| Task | A card on the Kanban board. An employee can be assigned to it and "run" it. |
| Run | One attempt by an employee to work on a task. It has a result, a cost and a list of what it read. |
| Approval | A request from an employee that a person must accept or reject before anything is changed. |

## Who can do what

| Role | Can |
|---|---|
| Viewer | Read everything in the project. |
| Member | Create tasks, start runs, chat, add documents, decide memory and subtask approvals. |
| Admin | Also hire, connect GitHub, decide outside actions, stop all employees, manage members. |
| Owner | Everything an admin can, and at least one owner always exists. |
| Platform admin | Works for the company that runs Uswah; sees all customers (see "Platform admin"). |

## How a normal day looks

1. An admin hires an employee and approves its job description.
2. A member adds a task and assigns it to the employee, then presses **Start work**.
3. The employee reads the job description, its memory, the project documents and (if allowed) GitHub files or web pages, and writes an answer.
4. If it wants to change something, a request appears under **Approvals**, and people with the right role get an email.
5. The person accepts the result, which moves the card to **Done**.

The **Demo project** (`/p/northstar`) lets anyone look around with simulated employees; see "Demo project".
