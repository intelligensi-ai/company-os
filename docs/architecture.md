# Architecture

Intelligensi.OS v1 is a single-VM Docker Compose deployment on Google Compute Engine.

## Decisions

### Docker Compose on GCE

Docker Compose is the deployment unit because v1 needs to be understandable, cheap, and reproducible. A single e2-small or e2-medium VM is enough for early internal use and keeps operational overhead low.

Kubernetes, GKE, and Cloud Run are intentionally excluded. They add cost and operational complexity before Intelligensi.OS needs horizontal scaling.

### Plane Community AIO

Plane Community Edition is deployed through the official `makeplane/plane-aio-community` image. This image contains the Plane web app, API, background workers, live server, and internal proxy.

Stateful dependencies remain separate containers:

- Postgres for relational data.
- Valkey for Redis-compatible cache and session data.
- RabbitMQ for background job messaging.
- MinIO for S3-compatible uploads.

This keeps the Plane runtime close to official recommendations while making backups and future migrations straightforward.

### Host Reverse Proxy

Nginx runs on the VM host and terminates public HTTPS. It forwards `plane.intelligensi.ai` traffic to the Plane container on `127.0.0.1:8080` and `uploads.intelligensi.ai` traffic to the MinIO S3 API on `127.0.0.1:9000`.

This separates public TLS, Certbot, and Cloudflare concerns from the application stack.

### Persistent Storage

Runtime data lives under `/opt/intelligensi-os/data` by default:

- `/opt/intelligensi-os/data/postgres`
- `/opt/intelligensi-os/data/valkey`
- `/opt/intelligensi-os/data/rabbitmq`
- `/opt/intelligensi-os/data/minio`
- `/opt/intelligensi-os/data/plane`

On GCE this directory should live on a persistent disk. The VM can be recreated while keeping the disk.

### Future Agents

Future AI agents live under `agents/` and should integrate through documented APIs, webhooks, queues, or separate services. They should not be embedded into the Plane deployment.

Expected future agent boundaries:

- `agents/chief-of-staff`
- `agents/cto`
- `agents/finance`
- `agents/marketing`

Integrations live under `integrations/` and should be kept separate from agent logic.

## Network Flow

```text
User
  -> Cloudflare DNS
  -> GCE VM :443
  -> Nginx + Let's Encrypt
  -> 127.0.0.1:8080
  -> Plane AIO container
  -> Postgres / Valkey / RabbitMQ / MinIO

Browser uploads
  -> uploads.intelligensi.ai
  -> GCE VM :443
  -> Nginx + Let's Encrypt
  -> 127.0.0.1:9000
  -> MinIO S3 API
```

## Cost Controls

- Start with one small VM.
- Use persistent disk snapshots or local backup archives plus optional GCS upload.
- Avoid managed databases until usage justifies the cost.
- Avoid Kubernetes and additional load balancers.
