#!/usr/bin/env bash
# SENTINEL Aftersales Command — one-command installer for a fresh Ubuntu server
# (Oracle Cloud Always Free, Ampere A1 or AMD; also works on any Ubuntu 22.04/24.04 VPS).
#
# What it does: installs Node.js 22, PostgreSQL and Caddy (automatic HTTPS), creates a
# non-superuser database role with a random password, builds the app, runs migrations,
# creates the first administrator, and starts everything as services that restart on boot.
#
# Usage (on the server, as the default "ubuntu" user):
#   curl -fsSL https://raw.githubusercontent.com/chisano168/FOTON-DEALER/main/scripts/deploy/oracle-setup.sh -o setup.sh
#   sudo bash setup.sh
# Optional settings (put before "bash"):
#   DOMAIN=service.example.com   use your own domain instead of the free <ip>.sslip.io name
#   BRANCH=main                  git branch to install
#   ADMIN_USER=admin             first administrator's username
#
# Safe to run again: it keeps the existing database, .env and passwords.
set -euo pipefail

REPO_URL="${REPO_URL:-https://github.com/chisano168/FOTON-DEALER.git}"
BRANCH="${BRANCH:-main}"
APP_DIR="${APP_DIR:-/opt/foton-service}"
APP_USER="foton"
ADMIN_USER="${ADMIN_USER:-admin}"
DB_NAME="foton_service"
DB_ROLE="foton_owner"

say()  { printf '\n\033[1;34m==> %s\033[0m\n' "$*"; }
ok()   { printf '    \033[32m✓\033[0m %s\n' "$*"; }
die()  { printf '\n\033[1;31mERROR: %s\033[0m\n' "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || die "Run with sudo:  sudo bash setup.sh"
. /etc/os-release
[ "${ID:-}" = "ubuntu" ] || die "This installer supports Ubuntu only (found: ${PRETTY_NAME:-unknown})."
export DEBIAN_FRONTEND=noninteractive

# ───────── 1. Swap (protects small 1 GB machines during the build) ─────────
say "Checking memory"
MEM_MB=$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo)
if [ "$MEM_MB" -lt 3000 ] && ! swapon --show | grep -q .; then
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  ok "Added 2 GB swap (RAM ${MEM_MB} MB)"
else
  ok "RAM ${MEM_MB} MB"
fi

# ───────── 2. System packages ─────────
say "Installing system packages (this takes a few minutes)"
echo 'iptables-persistent iptables-persistent/autosave_v4 boolean true' | debconf-set-selections
echo 'iptables-persistent iptables-persistent/autosave_v6 boolean true' | debconf-set-selections
apt-get update -qq
apt-get install -y -qq curl git ca-certificates gnupg openssl postgresql postgresql-contrib \
  debian-keyring debian-archive-keyring apt-transport-https iptables-persistent >/dev/null
ok "PostgreSQL $(psql --version | awk '{print $3}')"

if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 22 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash - >/dev/null
  apt-get install -y -qq nodejs >/dev/null
fi
ok "Node.js $(node -v)"

if ! command -v caddy >/dev/null; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -qq && apt-get install -y -qq caddy >/dev/null
fi
ok "Caddy $(caddy version | awk '{print $1}')"

# ───────── 3. Firewall: open 80/443 only (Oracle images block them by default) ─────────
say "Opening web ports 80 and 443"
for p in 80 443; do
  iptables -C INPUT -p tcp --dport "$p" -m conntrack --ctstate NEW -j ACCEPT 2>/dev/null \
    || iptables -I INPUT 1 -p tcp --dport "$p" -m conntrack --ctstate NEW -j ACCEPT
done
netfilter-persistent save >/dev/null 2>&1 || true
ok "Ports 80/443 open; PostgreSQL (5432) and the app (8080) stay private"

# ───────── 4. Application user and code ─────────
say "Fetching the application ($BRANCH)"
id "$APP_USER" >/dev/null 2>&1 || useradd --system --create-home --home-dir "/home/$APP_USER" --shell /usr/sbin/nologin "$APP_USER"
if [ -d "$APP_DIR/.git" ]; then
  sudo -u "$APP_USER" git -C "$APP_DIR" fetch -q origin "$BRANCH"
  sudo -u "$APP_USER" git -C "$APP_DIR" checkout -q "$BRANCH"
  sudo -u "$APP_USER" git -C "$APP_DIR" reset -q --hard "origin/$BRANCH"
else
  mkdir -p "$APP_DIR" && chown "$APP_USER:$APP_USER" "$APP_DIR"
  sudo -u "$APP_USER" git clone -q --branch "$BRANCH" "$REPO_URL" "$APP_DIR"
fi
ok "Code at $APP_DIR ($(sudo -u "$APP_USER" git -C "$APP_DIR" rev-parse --short HEAD))"

# ───────── 5. Database (dedicated non-superuser role, random password) ─────────
say "Preparing the database"
ENV_FILE="$APP_DIR/server/.env"
systemctl enable --now postgresql >/dev/null
if [ -f "$ENV_FILE" ]; then
  ok "Existing configuration kept ($ENV_FILE)"
else
  DB_PASS="$(openssl rand -hex 24)"
  if sudo -u postgres psql -tAc "SELECT 1 FROM pg_roles WHERE rolname='$DB_ROLE'" | grep -q 1; then
    sudo -u postgres psql -q -c "ALTER ROLE $DB_ROLE WITH LOGIN NOSUPERUSER NOBYPASSRLS CREATEDB PASSWORD '$DB_PASS';"
  else
    sudo -u postgres psql -q -c "CREATE ROLE $DB_ROLE WITH LOGIN NOSUPERUSER NOBYPASSRLS CREATEDB PASSWORD '$DB_PASS';"
  fi
  sudo -u postgres psql -tAc "SELECT 1 FROM pg_database WHERE datname='$DB_NAME'" | grep -q 1 \
    || sudo -u postgres psql -q -c "CREATE DATABASE $DB_NAME OWNER $DB_ROLE;"
  ADMIN_PASS="$(openssl rand -base64 24 | tr -dc 'A-Za-z0-9' | head -c 14)Fs7"
  umask 077
  cat > "$ENV_FILE" <<EOF
NODE_ENV=production
PORT=8080
HOST=127.0.0.1
DATABASE_URL=postgresql://$DB_ROLE:$DB_PASS@127.0.0.1:5432/$DB_NAME?schema=public
COOKIE_SECURE=true
TRUST_PROXY=1
SESSION_HOURS=12
STORAGE_DIR=$APP_DIR/server/storage
BACKUP_DIR=/var/backups/foton-service
MAX_UPLOAD_MB=15
SCHEDULER_ENABLED=true
CATALOG_SOURCE_URL=https://www.cpfoton.co.th/models
SEED_ADMIN_USERNAME=$ADMIN_USER
SEED_ADMIN_PASSWORD=$ADMIN_PASS
EOF
  chown "$APP_USER:$APP_USER" "$ENV_FILE"
  umask 022
  NEW_ADMIN=1
  ok "Database role and random passwords created"
fi
mkdir -p /var/backups/foton-service && chown "$APP_USER:$APP_USER" /var/backups/foton-service && chmod 700 /var/backups/foton-service

# ───────── 6. Build ─────────
say "Installing dependencies and building (5–10 minutes on the first run)"
cd "$APP_DIR"
sudo -u "$APP_USER" -H npm ci --no-audit --no-fund --loglevel=error
sudo -u "$APP_USER" -H npm run build --silent
sudo -u "$APP_USER" -H npm run db:migrate --silent
ok "Build and database migrations complete"

if [ "${NEW_ADMIN:-0}" = "1" ]; then
  sudo -u "$APP_USER" -H npm run db:seed --silent
  # The seed password is no longer needed on disk; the admin must change it at first login.
  sed -i '/^SEED_ADMIN_PASSWORD=/d' "$ENV_FILE"
  ok "First administrator created"
fi

# ───────── 7. Services ─────────
say "Starting services"
cat > /etc/systemd/system/foton-service.service <<EOF
[Unit]
Description=SENTINEL Aftersales Command
After=network-online.target postgresql.service
Wants=network-online.target

[Service]
Type=simple
User=$APP_USER
WorkingDirectory=$APP_DIR/server
Environment=NODE_ENV=production
ExecStart=/usr/bin/node dist/src/index.js
Restart=always
RestartSec=5
NoNewPrivileges=true
ProtectSystem=full
PrivateTmp=true

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable foton-service >/dev/null
systemctl restart foton-service

for _ in $(seq 1 30); do curl -sf http://127.0.0.1:8080/api/health >/dev/null && break; sleep 1; done
curl -sf http://127.0.0.1:8080/api/health >/dev/null || die "The application did not start. See: sudo journalctl -u foton-service -n 50"
ok "Application running"

# ───────── 8. HTTPS address ─────────
if [ -z "${DOMAIN:-}" ]; then
  PUBLIC_IP="$(curl -fsS --max-time 10 https://api.ipify.org || true)"
  [ -n "$PUBLIC_IP" ] || die "Could not detect the public IP. Re-run with DOMAIN=your.domain"
  DOMAIN="${PUBLIC_IP//./-}.sslip.io"
fi
cat > /etc/caddy/Caddyfile <<EOF
$DOMAIN {
    encode zstd gzip
    reverse_proxy 127.0.0.1:8080
}
EOF
systemctl enable caddy >/dev/null
systemctl restart caddy
ok "HTTPS address: https://$DOMAIN"

# ───────── Done ─────────
printf '\n\033[1;32m%s\033[0m\n' "════════════════════════════════════════════════════════════"
printf '\033[1;32m  SENTINEL Aftersales Command is installed\033[0m\n'
printf '  Open:      https://%s\n' "$DOMAIN"
if [ "${NEW_ADMIN:-0}" = "1" ]; then
  printf '  Login:     choose "Regional / Admin"\n'
  printf '  Username:  %s\n' "$ADMIN_USER"
  printf '  Password:  %s   (shown once — you must change it at first login)\n' "$ADMIN_PASS"
fi
printf '\n  The HTTPS certificate can take 1–2 minutes on first visit.\n'
printf '  Status:    sudo systemctl status foton-service\n'
printf '  Logs:      sudo journalctl -u foton-service -f\n'
printf '  Update:    sudo bash %s/scripts/deploy/oracle-update.sh\n' "$APP_DIR"
printf '\033[1;32m%s\033[0m\n' "════════════════════════════════════════════════════════════"
