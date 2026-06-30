#!/usr/bin/env bash
set -Eeuo pipefail

INSTALL_DIR="${INSTALL_DIR:-/opt/intelligensi-os}"
COMPOSE_DIR="${INSTALL_DIR}/infrastructure/docker"
ENV_FILE="${COMPOSE_DIR}/.env"

if [ ! -f "${ENV_FILE}" ]; then
  echo "Missing ${ENV_FILE}" >&2
  exit 1
fi

cd "${INSTALL_DIR}"

echo "Backing up before update"
"${INSTALL_DIR}/infrastructure/scripts/backup.sh"

if [ -d .git ]; then
  echo "Pulling repository changes"
  git pull --ff-only
fi

echo "Pulling container images"
docker compose --env-file "${ENV_FILE}" -f "${COMPOSE_DIR}/docker-compose.yml" pull

echo "Applying update"
docker compose --env-file "${ENV_FILE}" -f "${COMPOSE_DIR}/docker-compose.yml" up -d

echo "Update complete"
docker compose --env-file "${ENV_FILE}" -f "${COMPOSE_DIR}/docker-compose.yml" ps

