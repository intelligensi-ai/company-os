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

random_hex() {
  openssl rand -hex "${1:-32}"
}

env_value() {
  local key="$1"
  grep "^${key}=" "${ENV_FILE}" 2>/dev/null | tail -n1 | cut -d= -f2- || true
}

replace_or_add() {
  local key="$1"
  local value="$2"
  if grep -q "^${key}=" "${ENV_FILE}"; then
    sed -i "s|^${key}=.*|${key}=${value}|" "${ENV_FILE}"
  else
    printf '%s=%s\n' "$key" "$value" >> "${ENV_FILE}"
  fi
}

echo "Ensuring Plane CSV importer environment"
if [ -z "$(env_value PLANE_IMPORTER_HOST_PORT)" ]; then
  replace_or_add PLANE_IMPORTER_HOST_PORT "4177"
fi
if [ -z "$(env_value PLANE_BASE_URL)" ] && [ -n "$(env_value WEB_URL)" ]; then
  replace_or_add PLANE_BASE_URL "$(env_value WEB_URL)"
fi
if [ -z "$(env_value PLANE_IMPORTER_BASIC_AUTH_USERNAME)" ]; then
  replace_or_add PLANE_IMPORTER_BASIC_AUTH_USERNAME "admin"
fi
if [ -z "$(env_value PLANE_IMPORTER_BASIC_AUTH_PASSWORD)" ] || [ "$(env_value PLANE_IMPORTER_BASIC_AUTH_PASSWORD)" = "change-this-importer-password" ]; then
  replace_or_add PLANE_IMPORTER_BASIC_AUTH_PASSWORD "$(random_hex 18)"
fi

echo "Backing up before update"
"${INSTALL_DIR}/infrastructure/scripts/backup.sh"

if [ -d .git ]; then
  echo "Pulling repository changes"
  git pull --ff-only
fi

echo "Pulling public container images"
docker compose --env-file "${ENV_FILE}" -f "${COMPOSE_DIR}/docker-compose.yml" pull postgres valkey rabbitmq minio minio-init

echo "Applying update"
docker compose --env-file "${ENV_FILE}" -f "${COMPOSE_DIR}/docker-compose.yml" up -d --build

if [ -f "${INSTALL_DIR}/infrastructure/nginx/intelligensi-os.conf.template" ] && command -v nginx >/dev/null 2>&1; then
  echo "Updating Nginx route configuration"
  domain="$(env_value APP_DOMAIN)"
  uploads_domain="$(env_value UPLOADS_DOMAIN)"
  plane_host_port="$(env_value PLANE_HOST_PORT)"
  plane_importer_host_port="$(env_value PLANE_IMPORTER_HOST_PORT)"

  sed \
    -e "s|__DOMAIN__|${domain}|g" \
    -e "s|__PLANE_HOST_PORT__|${plane_host_port}|g" \
    -e "s|__PLANE_IMPORTER_HOST_PORT__|${plane_importer_host_port}|g" \
    -e "s|__UPLOADS_DOMAIN__|${uploads_domain}|g" \
    "${INSTALL_DIR}/infrastructure/nginx/intelligensi-os.conf.template" > /etc/nginx/sites-available/intelligensi-os
  nginx -t
  systemctl reload nginx
fi

echo "Update complete"
docker compose --env-file "${ENV_FILE}" -f "${COMPOSE_DIR}/docker-compose.yml" ps
