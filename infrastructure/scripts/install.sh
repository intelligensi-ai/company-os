#!/usr/bin/env bash
set -Eeuo pipefail

APP_NAME="Intelligensi.OS"
DOMAIN="${DOMAIN:-plane.intelligensi.ai}"
UPLOADS_DOMAIN="${UPLOADS_DOMAIN:-uploads.intelligensi.ai}"
ADMIN_EMAIL="${ADMIN_EMAIL:-develop@intelligensi.ai}"
INSTALL_DIR="${INSTALL_DIR:-/opt/intelligensi-os}"
REPO_URL="${REPO_URL:-https://github.com/intelligensi-ai/intelligensi-os.git}"
DATA_DIR="${DATA_DIR:-${INSTALL_DIR}/data}"
COMPOSE_DIR="${INSTALL_DIR}/infrastructure/docker"
ENV_FILE="${COMPOSE_DIR}/.env"

log() {
  printf '[%s] %s\n' "$APP_NAME" "$*"
}

require_root() {
  if [ "${EUID}" -ne 0 ]; then
    echo "Run this installer with sudo." >&2
    exit 1
  fi
}

random_hex() {
  openssl rand -hex "${1:-32}"
}

env_value() {
  local key="$1"
  local file="$2"
  grep "^${key}=" "$file" 2>/dev/null | tail -n1 | cut -d= -f2- || true
}

replace_or_add() {
  local key="$1"
  local value="$2"
  local file="$3"
  if grep -q "^${key}=" "$file"; then
    sed -i "s|^${key}=.*|${key}=${value}|" "$file"
  else
    printf '%s=%s\n' "$key" "$value" >> "$file"
  fi
}

install_packages() {
  log "Updating Ubuntu and installing packages"
  apt-get update
  DEBIAN_FRONTEND=noninteractive apt-get upgrade -y
  DEBIAN_FRONTEND=noninteractive apt-get install -y ca-certificates curl gnupg git nginx certbot python3-certbot-nginx openssl tar gzip

  if ! command -v docker >/dev/null 2>&1; then
    install -m 0755 -d /etc/apt/keyrings
    rm -f /etc/apt/keyrings/docker.gpg
    curl -fsSL https://download.docker.com/linux/ubuntu/gpg | gpg --dearmor -o /etc/apt/keyrings/docker.gpg
    chmod a+r /etc/apt/keyrings/docker.gpg
    . /etc/os-release
    echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/ubuntu ${VERSION_CODENAME} stable" > /etc/apt/sources.list.d/docker.list
    apt-get update
    DEBIAN_FRONTEND=noninteractive apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
  fi

  systemctl enable --now docker
  systemctl enable --now nginx
}

sync_repository() {
  log "Preparing repository at ${INSTALL_DIR}"
  if [ "$(pwd)" != "${INSTALL_DIR}" ]; then
    if [ -d "${INSTALL_DIR}/.git" ]; then
      git -C "${INSTALL_DIR}" pull --ff-only
    else
      rm -rf "${INSTALL_DIR}"
      git clone "${REPO_URL}" "${INSTALL_DIR}"
    fi
  fi
}

create_environment() {
  log "Creating environment and secrets"
  mkdir -p \
    "${DATA_DIR}" \
    "${DATA_DIR}/plane/logs/access" \
    "${DATA_DIR}/plane/logs/error" \
    "${DATA_DIR}/plane/data" \
    "${INSTALL_DIR}/backups" \
    /var/www/certbot
  local env_created=0
  if [ ! -f "${ENV_FILE}" ]; then
    cp "${COMPOSE_DIR}/.env.example" "${ENV_FILE}"
    env_created=1
  fi
  chmod 0600 "${ENV_FILE}"

  replace_or_add APP_DOMAIN "${DOMAIN}" "${ENV_FILE}"
  replace_or_add UPLOADS_DOMAIN "${UPLOADS_DOMAIN}" "${ENV_FILE}"
  replace_or_add DOMAIN_NAME "${DOMAIN}" "${ENV_FILE}"
  replace_or_add APP_PROTOCOL "https" "${ENV_FILE}"
  replace_or_add WEB_URL "https://${DOMAIN}" "${ENV_FILE}"
  replace_or_add CORS_ALLOWED_ORIGINS "https://${DOMAIN}" "${ENV_FILE}"
  replace_or_add AWS_S3_ENDPOINT_URL "https://${UPLOADS_DOMAIN}" "${ENV_FILE}"
  replace_or_add FILE_SIZE_LIMIT "26214400" "${ENV_FILE}"
  replace_or_add PLANE_IMAGE_SOURCE "makeplane/plane-aio-community" "${ENV_FILE}"
  replace_or_add PLANE_IMAGE_LOCAL "intelligensi-os/plane-aio-community" "${ENV_FILE}"
  replace_or_add DATA_DIR "${DATA_DIR}" "${ENV_FILE}"
  replace_or_add CERT_EMAIL "${ADMIN_EMAIL}" "${ENV_FILE}"
  replace_or_add PLANE_IMPORTER_HOST_PORT "4177" "${ENV_FILE}"
  replace_or_add PLANE_BASE_URL "https://${DOMAIN}" "${ENV_FILE}"

  if [ -z "$(env_value PLANE_IMPORTER_BASIC_AUTH_USERNAME "${ENV_FILE}")" ]; then
    replace_or_add PLANE_IMPORTER_BASIC_AUTH_USERNAME "admin" "${ENV_FILE}"
  fi

  if [ -z "$(env_value PLANE_IMPORTER_BASIC_AUTH_PASSWORD "${ENV_FILE}")" ] || [ "$(env_value PLANE_IMPORTER_BASIC_AUTH_PASSWORD "${ENV_FILE}")" = "change-this-importer-password" ]; then
    replace_or_add PLANE_IMPORTER_BASIC_AUTH_PASSWORD "$(random_hex 18)" "${ENV_FILE}"
  fi

  if [ "${env_created}" -eq 1 ]; then
    local postgres_password rabbitmq_password minio_access_key minio_secret_key secret_key live_secret
    postgres_password="$(random_hex 24)"
    rabbitmq_password="$(random_hex 24)"
    minio_access_key="intelligensi$(random_hex 12)"
    minio_secret_key="$(random_hex 32)"
    secret_key="$(random_hex 50)"
    live_secret="$(random_hex 32)"

    replace_or_add POSTGRES_PASSWORD "${postgres_password}" "${ENV_FILE}"
    replace_or_add RABBITMQ_PASSWORD "${rabbitmq_password}" "${ENV_FILE}"
    replace_or_add AWS_ACCESS_KEY_ID "${minio_access_key}" "${ENV_FILE}"
    replace_or_add AWS_SECRET_ACCESS_KEY "${minio_secret_key}" "${ENV_FILE}"
    replace_or_add SECRET_KEY "${secret_key}" "${ENV_FILE}"
    replace_or_add LIVE_SERVER_SECRET_KEY "${live_secret}" "${ENV_FILE}"
    replace_or_add DATABASE_URL "postgresql://plane:${postgres_password}@postgres:5432/plane" "${ENV_FILE}"
    replace_or_add AMQP_URL "amqp://plane:${rabbitmq_password}@rabbitmq:5672/plane" "${ENV_FILE}"
  fi
}

start_plane() {
  log "Starting Plane services"
  local plane_image_tag plane_image_source plane_image_local
  plane_image_tag="$(grep '^PLANE_IMAGE_TAG=' "${ENV_FILE}" | cut -d= -f2)"
  plane_image_source="$(grep '^PLANE_IMAGE_SOURCE=' "${ENV_FILE}" | cut -d= -f2)"
  plane_image_local="$(grep '^PLANE_IMAGE_LOCAL=' "${ENV_FILE}" | cut -d= -f2)"

  docker pull "${plane_image_source}:${plane_image_tag}"
  python3 "${INSTALL_DIR}/infrastructure/scripts/sanitize-plane-aio-image.py" \
    "${plane_image_source}:${plane_image_tag}" \
    "${plane_image_local}:${plane_image_tag}"

  docker compose --env-file "${ENV_FILE}" -f "${COMPOSE_DIR}/docker-compose.yml" pull postgres valkey rabbitmq minio minio-init
  docker compose --env-file "${ENV_FILE}" -f "${COMPOSE_DIR}/docker-compose.yml" up -d
}

configure_nginx() {
  log "Configuring bootstrap Nginx reverse proxy"
  local temp_conf="/etc/nginx/sites-available/intelligensi-os"
  local plane_host_port
  plane_host_port="$(grep '^PLANE_HOST_PORT=' "${ENV_FILE}" | cut -d= -f2)"

  cat > "${temp_conf}" <<NGINX
server {
    listen 80;
    listen [::]:80;
    server_name ${DOMAIN} ${UPLOADS_DOMAIN};

    location /.well-known/acme-challenge/ {
        root /var/www/certbot;
    }

    location / {
        proxy_pass http://127.0.0.1:${plane_host_port};
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto http;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "upgrade";
    }
}
NGINX

  ln -sf "${temp_conf}" /etc/nginx/sites-enabled/intelligensi-os
  rm -f /etc/nginx/sites-enabled/default
  nginx -t
  systemctl reload nginx
}

enable_https() {
  log "Requesting Let's Encrypt certificate for ${DOMAIN} and ${UPLOADS_DOMAIN}"
  certbot --nginx \
    --cert-name "${DOMAIN}" \
    -d "${DOMAIN}" \
    -d "${UPLOADS_DOMAIN}" \
    --expand \
    --non-interactive \
    --agree-tos \
    -m "${ADMIN_EMAIL}" \
    --redirect
}

install_final_nginx() {
  log "Installing final HTTPS Nginx reverse proxy"
  local temp_conf="/etc/nginx/sites-available/intelligensi-os"
  local plane_host_port plane_importer_host_port uploads_domain
  plane_host_port="$(grep '^PLANE_HOST_PORT=' "${ENV_FILE}" | cut -d= -f2)"
  plane_importer_host_port="$(grep '^PLANE_IMPORTER_HOST_PORT=' "${ENV_FILE}" | cut -d= -f2)"
  uploads_domain="$(grep '^UPLOADS_DOMAIN=' "${ENV_FILE}" | cut -d= -f2)"

  sed \
    -e "s|__DOMAIN__|${DOMAIN}|g" \
    -e "s|__PLANE_HOST_PORT__|${plane_host_port}|g" \
    -e "s|__PLANE_IMPORTER_HOST_PORT__|${plane_importer_host_port}|g" \
    -e "s|__UPLOADS_DOMAIN__|${uploads_domain}|g" \
    "${INSTALL_DIR}/infrastructure/nginx/intelligensi-os.conf.template" > "${temp_conf}"

  nginx -t
  systemctl reload nginx
}

install_backup_cron() {
  log "Installing automatic daily backup cron"
  cat > /etc/cron.d/intelligensi-os-backup <<CRON
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
30 2 * * * root ${INSTALL_DIR}/infrastructure/scripts/backup.sh >> /var/log/intelligensi-os-backup.log 2>&1
CRON
  chmod 0644 /etc/cron.d/intelligensi-os-backup
}

verify_health() {
  log "Verifying health"
  sleep 10
  docker compose --env-file "${ENV_FILE}" -f "${COMPOSE_DIR}/docker-compose.yml" ps
  curl -fsSIL "https://${DOMAIN}" >/dev/null
  curl -fsSIL "https://${DOMAIN}/csv-import/" >/dev/null || true
  curl -fsSIL "https://${UPLOADS_DOMAIN}/minio/health/live" >/dev/null
}

main() {
  require_root
  install_packages
  sync_repository
  create_environment
  start_plane
  configure_nginx
  enable_https
  install_final_nginx
  install_backup_cron
  verify_health

  log "Deployment complete"
  printf '\nFirst login URL: https://%s\n' "${DOMAIN}"
  printf 'CSV importer URL: https://%s/csv-import/\n' "${DOMAIN}"
  printf 'CSV importer username: %s\n' "$(env_value PLANE_IMPORTER_BASIC_AUTH_USERNAME "${ENV_FILE}")"
  printf 'CSV importer password is stored in: %s\n' "${ENV_FILE}"
  printf 'Uploads endpoint: https://%s\n' "${UPLOADS_DOMAIN}"
  printf 'Administrator setup: open the URL and create the first Plane workspace/admin account.\n'
  printf 'Repository path: %s\n' "${INSTALL_DIR}"
}

main "$@"
