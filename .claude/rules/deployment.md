---
paths:
  - ".github/**"
  - "apps/*/package.json"
  - "docs/architecture/deployment.md"
---
# Deployment rules

- Coolify deploys `uswah-api` and `uswah-web` from `main` through the `deploy` job in `.github/workflows/ci.yml`. Read `docs/architecture/deployment.md` first.
- Secrets go in Coolify and GitHub secrets, never in the repository.
- The deploy job must fail, not pass, when it cannot deploy. `AUTO_DEPLOY=off` is the only opt-out.
- Migrations run on deploy and are additive, so the old version keeps working while the new one starts.
