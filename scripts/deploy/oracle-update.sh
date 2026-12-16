#!/usr/bin/env bash
# SENTINEL Aftersales Command — update an installation made by oracle-setup.sh.
# Takes a database backup first, then pulls the latest code, rebuilds, migrates and restarts.
#   sudo bash /opt/foton-service/scripts/deploy/oracle-update.sh
set -euo pipefail

APP_DIR="${APP_DIR:-/opt/foton-service}"
APP_USER="foton"
BACKUP_DIR="/var/backups/foton-service"

[ "$(id -u)" -eq 0 ] || { echo "Run with sudo" >&2; exit 1; }
cd "$APP_DIR"
BRANCH="${BRANCH:-$(sudo -u "$APP_USER" git rev-parse --abbrev-ref HEAD)}"
DB_URL="$(grep '^DATABASE_URL=' server/.env | cut -d= -f2- | sed 's/?.*$//')"

echo "==> Backing up the database before updating"
mkdir -p "$BACKUP_DIR"
FILE="$BACKUP_DIR/pre-update-$(date +%Y%m%d-%H%M%S).dump"
# Tables use forced Row-Level Security: dump with the system scope so every dealer's rows are included.
PGOPTIONS="-c app.bypass_rls=on" pg_dump --enable-row-security --format=custom --no-owner --file "$FILE" "$DB_URL"
chown "$APP_USER:$APP_USER" "$FILE"; chmod 600 "$FILE"
echo "    saved $FILE"

echo "==> Updating code ($BRANCH)"
OLD="$(sudo -u "$APP_USER" git rev-parse --short HEAD)"
sudo -u "$APP_USER" git fetch -q origin "$BRANCH"
sudo -u "$APP_USER" git reset -q --hard "origin/$BRANCH"
NEW="$(sudo -u "$APP_USER" git rev-parse --short HEAD)"
echo "    $OLD -> $NEW"

echo "==> Building"
sudo -u "$APP_USER" -H npm ci --no-audit --no-fund --loglevel=error
sudo -u "$APP_USER" -H npm run build --silent
sudo -u "$APP_USER" -H npm run db:migrate --silent

echo "==> Restarting"
systemctl restart foton-service
for _ in $(seq 1 30); do curl -sf http://127.0.0.1:8080/api/health >/dev/null && break; sleep 1; done
if curl -sf http://127.0.0.1:8080/api/health >/dev/null; then
  echo "==> Done. Running version $NEW"
else
  echo "The application did not come back. Logs: sudo journalctl -u foton-service -n 80" >&2
  echo "To roll back the code: sudo -u $APP_USER git -C $APP_DIR reset --hard $OLD, then run this script with BRANCH unchanged." >&2
  echo "Database backup taken before the update: $FILE" >&2
  exit 1
fi
