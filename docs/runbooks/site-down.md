# The site or the API does not answer

1. Open `/api/v1/health` on the API's address. `{"status":"ok"}` means the API process is up. It does not check the database.
2. In Coolify, look at `uswah-api` and `uswah-web`: are both running? Read the newest lines of each log.
3. Match what you see:

| What you see | Likely cause | What to do |
|---|---|---|
| The web app loads, every request fails | API stopped, or `API_URL` of `uswah-web` is wrong | Restart `uswah-api`. `API_URL` is read when the web app is built, so redeploy `uswah-web` after changing it. |
| API log says the database cannot be reached | PostgreSQL stopped, or the disk is full | Check the PostgreSQL resource in Coolify and the server's disk space. |
| API log says the account bypasses row-level security | `DATABASE_APP_USER` is missing or points at a superuser | Set it to the restricted account and redeploy. Do not remove the check. |
| API log says `SIGNUP_MODE`, `DAILY_RUN_LIMIT` or an approval setting is wrong | A mistyped setting | Correct it in Coolify and redeploy. |
| Certificate error in the browser | The certificate was not renewed | Look at the proxy's log in Coolify. |

4. If it started right after a deploy, follow [bad-deploy.md](bad-deploy.md).
5. If errors are reported to Sentry, the newest issue there usually names the failing code.
