# task-manager

Generated with the CDIS project manager.

## Selected stack
- Frontend: **react** — front-end/react/
- Backend: **fastapi** — back-end/fastapi/

## Getting started
- Frontend guide: [front-end/react/README.md](front-end/react/README.md)
- Backend guide: [back-end/fastapi/README.md](back-end/fastapi/README.md)
- Deployment guide: [deployment/README.md](deployment/README.md)
- Project documentation: [docs/](docs/)

## Local Docker startup
The CLI creates deployment/compose/.env with the selected stack and build contexts. Keep those lines when adding the local secrets below.

1. Open deployment/compose/.env and add the required local values from deployment/env/production.env.example: PUBLIC_ORIGIN, DB_PASSWORD, DB_ROOT_PASSWORD, and JWT_ACCESS_SECRET. Do not replace the existing FRONTEND_BUILD_CONTEXT or BACKEND_BUILD_CONTEXT lines.
2. From the deployment/ directory, run the startup script for the selected backend:

```bash
cd deployment
CDIS_BACKEND=fastapi ./scripts/e2e-up.sh
```

The script builds and starts the selected stack, waits for the backend /health endpoint, then runs the database migration and seed job. Open http://localhost:8080 when it finishes.

On Windows, run these commands in WSL or Git Bash with Docker Desktop WSL integration enabled. The script requires Bash and curl.

To stop the stack, run docker compose -f compose/compose.yaml -f compose/compose.fastapi.yaml down from deployment/.

## Optional formatting
If you selected Prettier, install JavaScript dependencies in each affected project and run npm run format once to format the generated source. The format:check script can then verify formatting in CI.

## Production deployment
For production, copy `deployment/env/production.env.example` to `deployment/compose/.env.production` and fill in real secrets and image names. Selected stack defaults are recorded; optional third and fourth deploy.sh arguments override them:

```bash
cd deployment && ./scripts/deploy.sh <frontend-image-tag> <backend-image-tag>
```

Generated from cdis-engineering-template (schema 1.0).


## PerOSna Mobile

The offline-first Android application is under `mobile/`. Platform-independent
business logic is under `packages/domain/`. The existing React web client and
FastAPI backend remain in place as the future synchronization target and
reference implementation.

See [Mobile README](mobile/README.md) and
[offline-first architecture](docs/architecture/mobile-offline-first.md).

From the repository root:

```bash
npm install
npm run mobile:start
```
