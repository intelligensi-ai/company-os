# Intelligensi.OS

Intelligensi.OS is the internal company operating system for Intelligensi.ai. Version 1 uses Plane Community Edition as the project management engine, wrapped in a repository layout that leaves clear extension points for future AI agents and business integrations.

Plane is the underlying technology. The service users visit and operate is Intelligensi.OS.

## Architecture

The first production deployment is intentionally small:

- One Google Compute Engine VM running Ubuntu LTS.
- Docker Compose for all application services.
- Plane Community AIO image for the web, API, workers, live service, and internal Plane proxy.
- Separate Postgres, Valkey, RabbitMQ, and MinIO containers with persistent host-mounted data.
- Host Nginx for the public reverse proxy.
- Let's Encrypt certificates via Certbot.
- Cloudflare DNS for `plane.intelligensi.ai`.
- Local compressed backups, with optional upload to Google Cloud Storage.

This avoids Kubernetes, GKE, Cloud Run, and Terraform for v1. A single VM is cheaper and easier to operate while still leaving clean boundaries for future agents.

## Repository Layout

```text
.
├── README.md
├── docs/
├── infrastructure/
│   ├── docker/
│   ├── nginx/
│   └── scripts/
├── plane/
├── agents/
├── integrations/
└── .github/
```

`infrastructure/` owns deployment and operations. `plane/` holds Intelligensi.OS branding and Plane configuration notes. `agents/` and `integrations/` are intentionally empty foundations for future systems.

## Installation

On a new Ubuntu LTS VM:

```bash
git clone https://github.com/intelligensi-ai/intelligensi-os.git
cd intelligensi-os
sudo ./install.sh
```

Before running the installer, create a Cloudflare DNS `A` record:

- Name: `plane`
- Target: the VM external IP
- Proxy mode: DNS only during certificate issuance

After HTTPS works, Cloudflare can be switched back to proxied mode if SSL/TLS is set to Full or Full strict.

## Updating

```bash
cd /opt/intelligensi-os
sudo infrastructure/scripts/update.sh
```

Set `PLANE_IMAGE_TAG` in `infrastructure/docker/.env` to pin a specific Plane release. `latest` tracks the current Plane Community AIO image and is convenient, but pinning is safer for production.

## Backing Up

```bash
cd /opt/intelligensi-os
sudo infrastructure/scripts/backup.sh
```

Optional Google Cloud Storage upload:

```bash
sudo GCS_BUCKET=gs://intelligensi-os-backups infrastructure/scripts/backup.sh
```

Backups include:

- Postgres dump
- MinIO uploads
- RabbitMQ data
- Docker environment configuration
- Nginx site configuration

The installer creates a daily cron entry at `02:30` server time.

## Restoring

Copy a backup archive to the VM, then run:

```bash
cd /opt/intelligensi-os
sudo infrastructure/scripts/restore.sh /opt/intelligensi-os/backups/intelligensi-os-YYYYmmdd-HHMMSS.tar.gz
```

Restore stops the stack, restores data and configuration, starts the stack, and runs a health check.

## Troubleshooting

Check containers:

```bash
cd /opt/intelligensi-os/infrastructure/docker
sudo docker compose ps
sudo docker compose logs -f plane
```

Check the public proxy:

```bash
sudo nginx -t
sudo systemctl status nginx
sudo certbot certificates
```

Run the health check:

```bash
curl -I https://plane.intelligensi.ai
```

Common issues:

- DNS is not pointing at the VM.
- Cloudflare is proxying traffic before the first certificate is issued.
- Ports `80` and `443` are not open in the GCE firewall.
- The VM service account does not have permission to upload backups to the selected GCS bucket.

## Future Roadmap

- AI Chief of Staff agent.
- CTO agent.
- Finance agent.
- Marketing agent.
- Honey Badger integration.
- Signal integration.
- Deploy Studio integration.
- GitHub integration.
- Slack integration.
- Google Calendar integration.
- Gmail integration.
- Stripe integration.
- Google SSO and stricter domain onboarding.
- Centralized monitoring and alerting.

## Assumptions

- The VM runs Ubuntu 22.04 LTS or 24.04 LTS.
- The authenticated GCP project is the primary Intelligensi.ai project.
- The public hostname is `plane.intelligensi.ai`.
- DNS is managed in Cloudflare.
- The initial admin account is created through Plane's first-run onboarding flow.

