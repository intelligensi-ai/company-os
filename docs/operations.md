# Operations

## Daily Checks

```bash
cd /opt/intelligensi-os/infrastructure/docker
sudo docker compose ps
curl -I https://plane.intelligensi.ai
```

## Logs

```bash
sudo docker compose logs -f plane
sudo docker compose logs -f postgres
sudo journalctl -u nginx -f
```

## Restart

```bash
cd /opt/intelligensi-os/infrastructure/docker
sudo docker compose restart
```

## Update

```bash
cd /opt/intelligensi-os
sudo infrastructure/scripts/update.sh
```

## Certificate Renewal

Certbot installs its own renewal timer. Check it with:

```bash
sudo systemctl list-timers | grep certbot
sudo certbot renew --dry-run
```

## Disk Usage

```bash
df -h
sudo docker system df
sudo du -sh /opt/intelligensi-os/data /opt/intelligensi-os/backups
```

Avoid pruning volumes. They contain production data.

## Incident Procedure

1. Confirm DNS and VM status.
2. Check Nginx status and certificate validity.
3. Check Compose service status.
4. Inspect Plane logs.
5. Run a backup before destructive repair work.
6. Restore from the latest known-good backup if data corruption is confirmed.

