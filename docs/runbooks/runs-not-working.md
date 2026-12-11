# Tasks stay "In progress" or runs keep failing

Open the task: each attempt shows its steps and, if it failed, the reason.

| What you see | Cause | What to do |
|---|---|---|
| "Gemini request failed (429)" | The model's quota is used up | Wait, or raise the quota at Google. Runs retry three times, then fail. |
| "Gemini request failed (503)" or "could not be reached" | The model service is busy or down | Wait and start the run again. |
| "Gemini request failed (400)" or "(403)" | Wrong or revoked `GEMINI_API_KEY`, or a model name that no longer exists | Correct it in Coolify and redeploy `uswah-api`. |
| "The daily limit of ... runs is used up" | `DAILY_RUN_LIMIT` | It resets at midnight UTC. |
| "has used this month's budget" | The employee's budget | An admin raises it on the employee's page. |
| "The run was interrupted too many times" | The API stopped during three attempts | Read the API log in Coolify for crashes or memory problems. |
| Nothing happens at all, for every task | The API is down, or the worker cannot read the queue | Look for "Run queue could not be read" in the API log. Restarting `uswah-api` is safe: waiting runs are picked up again. |

A run can always be cancelled on the task. To stop every employee of a project at once, use "Stop all employees".
