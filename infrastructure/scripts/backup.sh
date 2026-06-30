#!/usr/bin/env bash
set -Eeuo pipefail

INSTALL_DIR="${INSTALL_DIR:-/opt/intelligensi-os}"
COMPOSE_DIR="${INSTALL_DIR}/infrastructure/docker"
ENV_FILE="${COMPOSE_DIR}/.env"
BACKUP_DIR="${BACKUP_DIR:-${INSTALL_DIR}/backups}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"
TIMESTAMP="$(date +%Y%m%d-%H%M%S)"
WORK_DIR="${BACKUP_DIR}/.work-${TIMESTAMP}"
ARCHIVE="${BACKUP_DIR}/intelligensi-os-${TIMESTAMP}.tar.gz"

mkdir -p "${WORK_DIR}" "${BACKUP_DIR}"

cleanup() {
  rm -rf "${WORK_DIR}"
}
trap cleanup EXIT

if [ ! -f "${ENV_FILE}" ]; then
  echo "Missing ${ENV_FILE}" >&2
  exit 1
fi

set -a
. "${ENV_FILE}"
set +a

echo "Creating Postgres dump"
docker compose --env-file "${ENV_FILE}" -f "${COMPOSE_DIR}/docker-compose.yml" exec -T postgres \
  pg_dump -U "${POSTGRES_USER}" "${POSTGRES_DB}" > "${WORK_DIR}/postgres.sql"

echo "Copying persistent data and configuration"
mkdir -p "${WORK_DIR}/data" "${WORK_DIR}/config"
tar -C "${DATA_DIR}" -cf "${WORK_DIR}/data/minio.tar" minio
tar -C "${DATA_DIR}" -cf "${WORK_DIR}/data/rabbitmq.tar" rabbitmq
tar -C "${DATA_DIR}" -cf "${WORK_DIR}/data/plane.tar" plane
cp "${ENV_FILE}" "${WORK_DIR}/config/docker.env"
cp "${COMPOSE_DIR}/docker-compose.yml" "${WORK_DIR}/config/docker-compose.yml"
if [ -f /etc/nginx/sites-available/intelligensi-os ]; then
  cp /etc/nginx/sites-available/intelligensi-os "${WORK_DIR}/config/nginx-intelligensi-os.conf"
fi

cat > "${WORK_DIR}/manifest.txt" <<MANIFEST
created_at=${TIMESTAMP}
app=Intelligensi.OS
domain=${APP_DOMAIN:-plane.intelligensi.ai}
compose_dir=${COMPOSE_DIR}
data_dir=${DATA_DIR}
MANIFEST

tar -C "${WORK_DIR}" -czf "${ARCHIVE}" .
chmod 0600 "${ARCHIVE}"
echo "Backup written: ${ARCHIVE}"

find "${BACKUP_DIR}" -maxdepth 1 -name 'intelligensi-os-*.tar.gz' -mtime "+${RETENTION_DAYS}" -delete

if [ -n "${GCS_BUCKET:-}" ]; then
  if command -v gcloud >/dev/null 2>&1; then
    echo "Uploading backup to ${GCS_BUCKET}"
    gcloud storage cp "${ARCHIVE}" "${GCS_BUCKET}/"
  else
    echo "GCS_BUCKET was set but gcloud is not installed." >&2
    exit 1
  fi
fi

