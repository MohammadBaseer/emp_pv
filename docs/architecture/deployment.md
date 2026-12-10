# Deployment

Moved from `CLAUDE.md` on 9 December 2026. This is public: addresses and secrets live in Coolify and in the repository's GitHub secrets, never here.


- Coolify (the owner's server) runs two applications from `main`: `uswah-api` (port 4000, health check `/api/v1/health`) and `uswah-web` (port 3000, `API_URL` points at the API address). Addresses and secrets live in Coolify and in the repository's GitHub secrets, never in this repository. The apps are built with Railpack from the public repository.
- The API's database settings are set in Coolify: `DATABASE_HOST` is the PostgreSQL resource's internal name. The API connects as the restricted account `uswah_app`.
- After tests pass on a push to `main`, the `deploy` job in `.github/workflows/ci.yml` asks Coolify to deploy both apps (Coolify API, `POST /api/v1/deploy?uuid=...`). It needs four GitHub secrets: `COOLIFY_URL`, `COOLIFY_TOKEN`, `COOLIFY_API_UUID`, `COOLIFY_WEB_UUID`. Without them the job fails (see the end of this page). Before the harness work of 9 December 2026 it passed silently, so on that day PR #61 looked deployed when nothing was and was deployed by hand.
- Migrations run on every API deploy: `uswah-api` has the Coolify post-deployment command `pnpm --filter @uswah/db run db:migrate` (it runs in the new container after the health check passes; tested on 7 December 2026, the log says "Migrations applied"). Migrations must stay additive and safe to run while the old version is still serving, because the new code starts a moment before they finish. A failed migration shows as a failed step in the deploy log.
- Coolify itself is reached over https on its own address under the owner's domain (set as the instance URL in Coolify's settings); `COOLIFY_URL` should be that https address, not the IP.


## What the deploy job does when a secret is missing

Since the harness work of 9 December 2026 the `deploy` job **fails** when one of the four secrets is empty, so that a merge cannot look deployed when nothing was. To deploy by hand on purpose, set the repository variable `AUTO_DEPLOY` to `off` (Settings, Secrets and variables, Actions, Variables): the job then says so and passes without deploying.
