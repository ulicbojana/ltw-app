# infra

Infrastructure as code (Terraform, per `docs/technical-plan.md` section 2).
Not an npm workspace. Data region is [OPEN] and will be a variable chosen at deployment.

Terraform: empty for now.

`local/` holds files for local development only: the init script for the Docker Compose Postgres (`docker-compose.yml` in the repo root). See the main README, "Local PostgreSQL with Docker".
