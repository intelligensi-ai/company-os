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
- Cloudflare DNS for `plane.intelligensi.ai` and `uploads.intelligensi.ai`.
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

Also create a second `A` record:

- Name: `uploads`
- Target: the VM external IP
- Proxy mode: DNS only during certificate issuance

After HTTPS works, Cloudflare can be switched back to proxied mode if SSL/TLS is set to Full or Full strict.

## Updating

```bash
cd /opt/intelligensi-os
sudo infrastructure/scripts/update.sh
```

Set `PLANE_IMAGE_TAG` in `infrastructure/docker/.env` to pin a specific Plane release. The default is `stable`; pinning to a version such as `v1.3.1` is safer once production is live.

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

## CSV Issue Import

Plane Community Edition does not expose the CSV import UI in this deployment, so this repo includes a local importer that creates issues through the Plane API.

Install dependencies:

```bash
npm install
```

Start the drag-and-drop UI:

```bash
npm run plane-importer:ui
```

Open:

```text
http://127.0.0.1:4177
```

The UI reads `PLANE_API_TOKEN` server-side and supports dry run, API check, import, undo preview, and confirmed undo.
It also loads available Plane projects into a dropdown for the selected workspace while keeping the project field editable for manual UUID entry.

Dry run:

```bash
PLANE_BASE_URL=https://plane.intelligensi.ai \
PLANE_API_TOKEN=your_token_here \
PLANE_WORKSPACE_SLUG=intelligensi-ai \
PLANE_PROJECT_ID=deploy-studio \
npm run import:plane -- ./deploy_studio_plane_import.csv --dry-run
```

Read-only API check:

```bash
npm run import:plane -- ./deploy_studio_plane_import.csv --check
```

Real import:

```bash
npm run import:plane -- ./deploy_studio_plane_import.csv
```

Undo preview:

```bash
npm run import:plane -- ./deploy_studio_plane_import.csv --undo
```

Confirmed undo:

```bash
npm run import:plane -- ./deploy_studio_plane_import.csv --undo --confirm
```

The importer lives in `tools/plane-csv-importer/`. It supports `Title`, `Description`, `Priority`, and best-effort labels. Fields such as `State`, `Assignee`, `Module`, `Epic`, `Estimate`, and `Due Date` are currently logged and skipped.

The deployment also exposes the importer at:

```text
https://plane.intelligensi.ai/csv-import/
```

That page is protected with Basic Auth from `PLANE_IMPORTER_BASIC_AUTH_USERNAME` and `PLANE_IMPORTER_BASIC_AUTH_PASSWORD` in `/opt/intelligensi-os/infrastructure/docker/.env`. The importer uses `tools/plane-csv-importer/src/import-plane-csv.ts` on the server side, so `PLANE_API_TOKEN`, `PLANE_WORKSPACE_SLUG`, and `PLANE_PROJECT_ID` must be configured in the same env file before running a real import.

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
curl -I https://uploads.intelligensi.ai/minio/health/live
```

Common issues:

- DNS is not pointing at the VM.
- Cloudflare is proxying traffic before the first certificate is issued.
- `uploads.intelligensi.ai` is missing or not included on the Let's Encrypt certificate.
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
- The public hostnames are `plane.intelligensi.ai` and `uploads.intelligensi.ai`.
- DNS is managed in Cloudflare.
- The initial admin account is created through Plane's first-run onboarding flow.
