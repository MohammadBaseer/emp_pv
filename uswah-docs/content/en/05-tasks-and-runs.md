---
title: Tasks, runs and the Kanban board
---

## The board

![The board](img/kanban-board.jpg)

Tasks are cards in columns: **Backlog, To do, In progress, Needs approval, Needs review, Done**. Drag a card to change its column. (Drag reordering inside a column is not available yet.)

![Creating a task](img/task-form.jpg)

**New task**: a title, an optional assignee and description. Only active employees can be assigned.

## The task drawer

![A task](img/task-drawer.jpg)

Click a card to open it. You can change the title, status, assignee and priority, write a description, add comments, see the runs, and press **Start work**.

## Runs

![A working run](img/run-working.jpg)

**Start work** queues a run. The run is stored in PostgreSQL, so it survives a restart, is retried when the model is busy and can be **cancelled**.

![The result](img/run-result.jpg)

The result shows the answer, how many tokens were used, which memory notes and which documents the run was given (with "(parts)" when a document was only given partly), and whether meaning search was used. Press **Accept** to move the card to Done, or ask for changes with a comment.

![Files read](img/run-files-read.jpg)

When the employee reads GitHub files or web pages, each is listed with its size.

![Done](img/kanban-board-done.jpg)

When a card is done, a "Great work!" message counts completed tasks.

![Progress](img/kanban-progress.jpg)

The **progress** view shows the stages, overall progress and finished subtasks. Bars show only real numbers: finished subtasks, or that a run is working.

![Subtasks](img/task-subtasks.jpg)

Subtasks proposed by the employee and approved by a person appear on the card.

![Busy board](img/kanban-board-busy.jpg)

## Limits and budgets

![The AI model page](img/model.jpg)

The **AI model** page shows the model, today's runs against the **daily limit** of the organization (`DAILY_RUN_LIMIT`) and each employee's **monthly budget**. When a limit is reached, new runs and chat replies are refused with a clear message. Chat replies also count.

## The kill switch

![The account menu](img/account-menu.jpg)

Owners and admins open the account menu and choose **Stop all employees**.

![All employees stopped](img/kill-switch.jpg)

Queued and working runs are cancelled, and new runs and chat replies are refused until someone presses **Turn off**. Pending approvals can still be decided. Other people see the red banner after a reload.
