# A deploy failed, or a new version broke something

How deploying works: `docs/architecture/deployment.md`.

## The deploy did not happen
1. On GitHub, open the failed `deploy` job. It names a missing secret, or shows what Coolify answered.
2. Fix it and run the job again, or deploy both apps by hand from Coolify.

## A migration failed
1. In Coolify, read the post-deployment log of `uswah-api`. Success says "Migrations applied".
2. The new code is already serving, so features that need the migration fail until it is applied.
3. Do not edit a migration that is on `main`. Fix the problem with a new migration, or roll back.

## The new version is broken
1. In Coolify, redeploy the previous successful deployment of the app that broke (both, if unsure).
2. Migrations are not undone. They are normally additive, so the older version still works with the newer database. Check the pull request first: a migration that removes something cannot be rolled back.
3. Revert the pull request on GitHub, so that the next merge does not bring the problem back.
