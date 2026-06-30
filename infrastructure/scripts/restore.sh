#!/usr/bin/env bash
set -Eeuo pipefail

INSTALL_DIR="${INSTALL_DIR:-/opt/intelligensi-os}"
COMPOSE_DIR="${INSTALL_DIR}/infrastructure/docker"
ENV_FILE="${COMPOSE_DIR}/.env"
BACKUP_ARCHIVE="${1:-}"
RESTORE_DIR="${INSTALL_DIR}/backups/.restore-$(date +%Y%m%d-%H%M%S)"

if [ -z "${BACKUP_ARCHIVE}" ] || [ ! -f "${BACKUP_ARCHIVE}" ]; then
  echo "Usage: $0 /path/to/intelligensi-os-YYYYmmdd-HHMMSS.tar.gz" >&2
  exit 1
fi

mkdir -p "${RESTORE_DIR}"
cleanup() {
  rm -rf "${RESTORE_DIR}"
}
trap cleanup EXIT

tar -C "${RESTORE_DIR}" -xzf "${BACKUP_ARCHIVE}"

if [ ! -f "${RESTORE_DIR}/config/docker.env" ]; then
  echo "Backup is missing config/docker.env" >&2
  exit 1
fi

echo "Stopping Intelligensi.OS"
docker compose --env-file "${ENV_FILE}" -f "${COMPOSE_DIR}/docker-compose.yml" down

cp "${RESTORE_DIR}/config/docker.env" "${ENV_FILE}"
chmod 0600 "${ENV_FILE}"

set -a
. "${ENV_FILE}"
set +a

mkdir -p "${DATA_DIR}"
rm -rf "${DATA_DIR}/minio" "${DATA_DIR}/rabbitmq" "${DATA_DIR}/plane" "${DATA_DIR}/postgres"
mkdir -p "${DATA_DIR}/minio" "${DATA_DIR}/rabbitmq" "${DATA_DIR}/plane" "${DATA_DIR}/postgres"
tar -C "${DATA_DIR}" -xf "${RESTORE_DIR}/data/minio.tar"
tar -C "${DATA_DIR}" -xf "${RESTORE_DIR}/data/rabbitmq.tar"
tar -C "${DATA_DIR}" -xf "${RESTORE_DIR}/data/plane.tar"

echo "Starting Postgres for database restore"
docker compose --env-file "${ENV_FILE}" -f "${COMPOSE_DIR}/docker-compose.yml" up -d postgres
sleep 10
docker compose --env-file "${ENV_FILE}" -f "${COMPOSE_DIR}/docker-compose.yml" exec -T postgres \
  psql -U "${POSTGRES_USER}" -d postgres -c "DROP DATABASE IF EXISTS ${POSTGRES_DB};"
docker compose --env-file "${ENV_FILE}" -f "${COMPOSE_DIR}/docker-compose.yml" exec -T postgres \
  psql -U "${POSTGRES_USER}" -d postgres -c "CREATE DATABASE ${POSTGRES_DB};"
docker compose --env-file "${ENV_FILE}" -f "${COMPOSE_DIR}/docker-compose.yml" exec -T postgres \
  psql -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" < "${RESTORE_DIR}/postgres.sql"

echo "Starting full stack"
docker compose --env-file "${ENV_FILE}" -f "${COMPOSE_DIR}/docker-compose.yml" up -d
sleep 10
docker compose --env-file "${ENV_FILE}" -f "${COMPOSE_DIR}/docker-compose.yml" ps
echo "Restore complete"

