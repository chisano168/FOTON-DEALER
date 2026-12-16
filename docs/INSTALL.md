# Installation Guide

This guide installs SENTINEL Aftersales Command on one server: a Windows PC, a Linux machine or a small office server that stays switched on. Dealers never install anything; they use a web browser.

## 1. Requirements

| Item | Minimum |
|---|---|
| Operating system | Ubuntu 22.04+/Debian 12+, or Windows 10/11 (64-bit) |
| CPU / RAM / Disk | 2 cores · 4 GB RAM · 20 GB free (more for photos and backups) |
| Node.js | 20 LTS or newer (22 LTS recommended) |
| PostgreSQL | 16 (14+ works) |
| Network | Fixed LAN IP for the server is recommended |

## 2. Install the software

**Ubuntu / Debian**
```bash
sudo apt-get update
sudo apt-get install -y postgresql postgresql-contrib
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt-get install -y nodejs
```

**Windows**: install Node.js 22 LTS from nodejs.org and PostgreSQL 16 from postgresql.org (EDB installer). Make sure `C:\Program Files\PostgreSQL\16\bin` is on PATH, or set `PG_BIN_DIR` in `.env`.

## 3. Create the database

The application role must **not** be a superuser: superusers bypass Row-Level Security, which is the database-level guard between dealers.

```bash
sudo -u postgres psql <<'SQL'
CREATE ROLE foton_owner LOGIN PASSWORD 'choose-a-long-random-password' NOSUPERUSER CREATEDB;
CREATE DATABASE foton_service OWNER foton_owner;
SQL
```
`CREATEDB` is only needed for running the test suite and the restore test (`scripts/restore-test.sh`).

## 4. Get the code and configure it

```bash
git clone <your repository URL> foton-service-command
cd foton-service-command
npm install
cp server/.env.example server/.env
```

Edit `server/.env`:

| Variable | Set to |
|---|---|
| `DATABASE_URL` | `postgresql://foton_owner:<password>@127.0.0.1:5432/foton_service?schema=public` |
| `SEED_ADMIN_USERNAME` / `SEED_ADMIN_PASSWORD` | The first administrator account. Use a strong password (≥ 10 characters, letters and digits). You must change it at first login |
| `COOKIE_SECURE` | `true` once the site is served over HTTPS (see DEPLOYMENT.md) |
| `TRUST_PROXY` | `true` only when running behind a reverse proxy or tunnel on the same machine |
| `STORAGE_DIR`, `BACKUP_DIR` | Where photos/reports and backups are written. Put backups on a different disk if possible |

Never commit `server/.env`. It is already listed in `.gitignore`.

## 5. Create the tables and the first administrator

```bash
npm run db:migrate      # applies all migrations, including Row-Level Security policies
npm run db:seed         # roles, permissions, delay categories, QC templates, first admin
```

Once you have logged in successfully, remove `SEED_ADMIN_PASSWORD` from `.env`.

Optional: training data for three DEMO dealers (never in production):
```bash
npm run db:demo -w server
```

## 6. Build and start

```bash
npm run build
npm start
```

Open `http://<server-ip>:8080`, choose **Regional / Admin** login, sign in as the seeded admin and set a new password.

## 7. First configuration (in the Admin panel)

1. **Dealers**: create each dealer, its service centers and bays, and set its 6-digit PIN.
2. **Users**: create users and assign roles; assign dealers to regional managers.
3. **Settings**: review the aging thresholds (4/7/14/30 days), the follow-up schedule, the alert rules and the backup schedule.
4. **Model catalog**: run **Sync** and approve the preview to load the official FOTON models.
5. **Backups**: take one backup and run the restore test (see BACKUP_RESTORE.md).

To run it as a service that starts automatically, continue with **DEPLOYMENT.md**.

## 8. Verify the installation

```bash
curl http://127.0.0.1:8080/api/health          # {"ok":true,...}
```

Optional full test run (needs a separate test database):
```bash
sudo -u postgres psql -c "CREATE DATABASE foton_test OWNER foton_owner;"
TEST_DATABASE_URL=postgresql://foton_owner:<password>@127.0.0.1:5432/foton_test?schema=public npm test
```
