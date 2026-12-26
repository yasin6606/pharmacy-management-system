# Infrastructure

## Architecture

```
Browser → :80 Nginx
              ├─ /api/*  → backend:3001  (Express)
              ├─ /health → backend:3001
              └─ /*      → frontend:3000 (Next.js)

Internal network only:
  postgres:5432   redis:6379   backend   frontend
```

### Why this layout?

| Choice | Reason |
|--------|--------|
| **Nginx as sole public entry** | TLS termination later, path routing, one attack surface |
| **No published Postgres/Redis ports** | DB is not reachable from the internet by default |
| **Redis in the stack** | Shared login rate-limits if you scale `backend` replicas |
| **Postgres 16** | Supported release |
| **Secrets via `.env`** | No passwords/JWT in git |
| **`TYPEORM_SYNCHRONIZE=false`** | Schema changes go through migrations in real deploys |
| **`CORS_ORIGIN`** | Browser origin allowlist for the API |
| **`JWT_EXPIRES_IN` default 8h** | Shorter access window for POS environments |
| **Healthchecks** | Compose waits until services are actually ready |
| **Structured logs** | Backend emits requestId + duration; use `docker compose logs -f backend` |

## Quick start (local / any VPS)

```bash
cd infrastructure
cp .env.example .env
# edit POSTGRES_PASSWORD, JWT_SECRET, CORS_ORIGIN

docker compose up --build -d
```

Open http://localhost (or `HTTP_PORT` from `.env`).

First visit → **Setup** page → create manager → login.

### Schema strategy

With `TYPEORM_SYNCHRONIZE=false` (the default) the backend applies pending migrations from
`backend/src/migrations/` at startup. They create the schema on an empty database and upgrade
existing installs, including ones first created with `TYPEORM_SYNCHRONIZE=true`.
Back up the database before upgrading.

```bash
# optional: run them by hand (DATABASE_URL must reach Postgres)
cd ../backend
npm install
npm run migration:run
```

## Logging & debugging

```bash
docker compose logs -f backend
docker compose logs -f frontend
docker compose logs -f nginx
```

Optional backend env:

- `LOG_LEVEL=debug|info|warn|error`
- `LOG_TO_FILES=true` — prefer stdout in Docker

Each API error includes `requestId`; the same id is on response header `x-request-id`.

See [docs/ERROR_HANDLING_AND_LOGGING.md](../docs/ERROR_HANDLING_AND_LOGGING.md).

## Free cloud deploy (Azure for Students)

A 1 GB VM with managed PostgreSQL and automatic HTTPS, created by one script:

→ **[deploy/azure.md](./deploy/azure.md)**

The files are in `azure/`. That stack uses Caddy instead of Nginx, so make route and header changes in both
`nginx.conf` and `azure/Caddyfile`.

## Free cloud deploy (Oracle Always Free)

Full walkthrough for Ampere A1 (ARM, 2 OCPU / 12 GB):

→ **[deploy/oracle-cloud.md](./deploy/oracle-cloud.md)**

Scripts:

| Script | Purpose |
|--------|---------|
| `deploy/bootstrap-oracle.sh` | Install Docker + UFW on Ubuntu ARM |
| `deploy/update.sh` | `git pull` + rebuild stack |

## Useful commands

```bash
docker compose ps
docker compose up -d --build backend frontend
docker compose restart nginx # pick up the new container addresses
docker compose down          # keep volumes
docker compose down -v       # wipe DB + Redis data
```

## Local DB access (optional)

Create `docker-compose.override.yaml`:

```yaml
services:
  postgres:
    ports:
      - "5432:5432"
```

## Scaling the API

```bash
docker compose up -d --scale backend=2
docker compose restart nginx
```

Redis keeps rate-limit counters consistent across replicas. (POS in-memory sessions are **not** shared across replicas yet.)

## TLS

Terminate TLS on Nginx (or a cloud load balancer in front of it).
Do not publish backend/frontend ports when TLS is enabled at the edge.
Set `CORS_ORIGIN` to your HTTPS origin(s).
