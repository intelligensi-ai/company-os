# Deployment

## Prerequisites

- Ubuntu 22.04 LTS or 24.04 LTS VM on Google Compute Engine.
- Firewall allows TCP `80` and `443`.
- Cloudflare DNS controls `intelligensi.ai`.
- `plane.intelligensi.ai` points to the VM external IP.
- `uploads.intelligensi.ai` points to the same VM external IP.
- DNS-only mode is recommended for first certificate issuance.

## One-Command Install

```bash
git clone https://github.com/intelligensi-ai/intelligensi-os.git
cd intelligensi-os
sudo ./install.sh
```

The installer:

1. Updates Ubuntu packages.
2. Installs Docker Engine and the Compose plugin.
3. Installs Nginx, Certbot, Git, OpenSSL, and Google Cloud CLI if available from apt.
4. Places the repository at `/opt/intelligensi-os`.
5. Creates `infrastructure/docker/.env` from `.env.example`.
6. Generates production secrets.
7. Starts Plane and dependencies.
8. Configures Nginx.
9. Requests a Let's Encrypt certificate.
10. Installs a daily backup cron entry.
11. Verifies the public health endpoint.

## Environment

The primary configuration file is:

```text
/opt/intelligensi-os/infrastructure/docker/.env
```

Important values:

- `APP_DOMAIN=plane.intelligensi.ai`
- `UPLOADS_DOMAIN=uploads.intelligensi.ai`
- `WEB_URL=https://plane.intelligensi.ai`
- `AWS_S3_ENDPOINT_URL=https://uploads.intelligensi.ai`
- `POSTGRES_PASSWORD`
- `RABBITMQ_PASSWORD`
- `SECRET_KEY`
- `LIVE_SERVER_SECRET_KEY`
- `AWS_ACCESS_KEY_ID`
- `AWS_SECRET_ACCESS_KEY`
- `DATA_DIR=/opt/intelligensi-os/data`

Do not commit the generated `.env` file.

## Google Cloud

Use the currently authenticated GCP project for VM and backup resources.

Recommended VM shape for the first deployment:

- Machine: `e2-small` for test, `e2-medium` for production.
- Disk: Ubuntu LTS boot disk, at least 30 GB.
- Optional data disk: mount at `/opt/intelligensi-os/data`.

## Cloudflare

Create:

```text
Type: A
Name: plane
Value: <GCE external IP>
Proxy: DNS only for initial certificate issuance

Type: A
Name: uploads
Value: <GCE external IP>
Proxy: DNS only for initial certificate issuance
```

After the certificate is active, Cloudflare may be switched to proxied mode with SSL/TLS set to Full strict.
