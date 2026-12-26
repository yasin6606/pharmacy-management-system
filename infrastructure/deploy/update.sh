#!/usr/bin/env bash
# Pull latest code and rebuild the Compose stack (run from anywhere).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
INFRA="${ROOT}/infrastructure"

echo "==> Repo: ${ROOT}"
cd "${ROOT}"
git pull --ff-only

cd "${INFRA}"
if [[ ! -f .env ]]; then
  echo "ERROR: ${INFRA}/.env missing. Copy .env.example and set secrets first."
  exit 1
fi

echo "==> Rebuild & restart"
docker compose up --build -d
# Nginx resolves container addresses only at startup; rebuilt containers may have new ones
docker compose restart nginx
docker compose ps

echo "==> Health"
HTTP_PORT="$(sed -n 's/^HTTP_PORT=//p' .env | tail -n 1 | tr -d "\"' \r")"
HEALTH_URL="http://127.0.0.1:${HTTP_PORT:-80}/health"
if ! curl -fsS --retry 15 --retry-delay 2 --retry-all-errors "${HEALTH_URL}"; then
  echo
  echo "ERROR: ${HEALTH_URL} is not healthy. Check: docker compose logs backend nginx"
  exit 1
fi
echo
echo "Update complete."
