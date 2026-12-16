# Backup and Restore

> **A backup is not valid until it has been restored successfully.** The system marks each backup as *archive readable*, which is not the same thing. Run the restore test below after installation, after every upgrade, and at least once a month.

## What is backed up

| Kind | Content | File |
|---|---|---|
| **Database** | All records: dealers, users (hashes only), jobs, history, parts, alerts, reports metadata, audit log | `BACKUP_DIR/foton-db-YYYY-MM-DD-HH-mm-ss.dump` (pg_dump custom format) |
| **Files** | Uploaded photos, attachments and generated report files (`STORAGE_DIR`) | `BACKUP_DIR/foton-files-YYYY-MM-DD-HH-mm-ss.tar.gz` |

Each backup records its size, SHA-256 checksum and a structural check in **Admin → Backups**.

**Not included:** `server/.env`. Store a copy of it separately and securely, for example in a password manager. Without `DATABASE_URL` and the other settings the backup can still be restored, but you will need to recreate the configuration.

### Row-Level Security and backups

All dealer data tables use *forced* Row-Level Security, which also applies to the table owner. The built-in backup handles this: it runs `pg_dump --enable-row-security` with the system scope set for that one session, so every dealer's rows are included. If you take manual backups with `pg_dump`, do the same:

```bash
PGOPTIONS="-c app.bypass_rls=on" pg_dump --enable-row-security --format=custom --no-owner \
  --file foton-manual.dump "postgresql://foton_owner:<password>@127.0.0.1:5432/foton_service"
```

A plain `pg_dump` fails with *"query would be affected by row-level security policy"*.

## Schedule and retention

Defaults: daily at **02:15** (Asia/Bangkok), keeping **14 days**. You can change both in **Admin → Settings → Backup**. You can also start a backup at any time from **Admin → Backups**.

### Keep a copy somewhere else

Backups on the same disk do not survive a disk failure, theft or fire. At least weekly, copy the newest `.dump` and `.tar.gz` to:
- an external USB drive kept off-site, or
- a cloud folder you already have (Google Drive, OneDrive). Encrypt it first, because the database contains customer personal data (PDPA):
  ```bash
  gpg --symmetric --cipher-algo AES256 foton-db-2026-12-15-02-15-00.dump
  ```

## Restore test (prove a backup works)

`scripts/restore-test.sh` restores a database backup into a **temporary** database and checks that:
1. `pg_restore` completes without errors,
2. every table has exactly the number of rows stored in the backup,
3. the migration history is present,
4. Row-Level Security is still enabled and forced, and dealer data is not readable without a scope.

The live database is only read, never changed. The temporary database is dropped afterwards.

```bash
cd /opt/foton-service-command
DATABASE_URL="postgresql://foton_owner:<password>@127.0.0.1:5432/foton_service" \
  scripts/restore-test.sh server/backups/foton-db-2026-12-15-02-15-00.dump
```

Expected output ends with:
```
== RESULT: PASS — backup restored and verified (...)
```

Record the date and result, for example in the Admin → Audit notes or your IT log. On **FAIL**, do not rely on that backup. Take a new one and test again.

On Windows, run the script from *Git Bash* (installed with Git for Windows), or follow the manual steps below.

### File backup check

```bash
tar -tzf server/backups/foton-files-2026-12-15-02-15-00.tar.gz | head
```

## Full restore (disaster recovery)

Use this after server loss, or to move to a new server.

1. Install the software and create the role, as in INSTALL.md steps 1–3. Do **not** run `db:seed`.
2. Stop the application: `sudo systemctl stop foton-service`.
3. Restore the database into an empty database:
   ```bash
   sudo -u postgres psql -c "DROP DATABASE IF EXISTS foton_service;"
   sudo -u postgres psql -c "CREATE DATABASE foton_service OWNER foton_owner;"
   pg_restore --no-owner --exit-on-error \
     --dbname "postgresql://foton_owner:<password>@127.0.0.1:5432/foton_service" \
     foton-db-YYYY-MM-DD-HH-mm-ss.dump
   ```
4. Restore the files:
   ```bash
   tar -xzf foton-files-YYYY-MM-DD-HH-mm-ss.tar.gz -C server/
   ```
   The archive contains a top-level `storage/` folder, so this recreates `server/storage/`. If `STORAGE_DIR` points elsewhere, extract into that folder's parent.
5. Restore `server/.env`, then run `npm run db:migrate`. This applies any newer migrations; it is safe when there are none.
6. Start the application and log in. Check a few recent jobs, photos and the Admin → Audit log.

Restoring returns the system to the moment of the backup. Anything entered after that time must be re-entered.

## Verified in development

On 2026-12-15 a backup taken from **Admin → Backups** was restored with `scripts/restore-test.sh`. All 45 tables matched their row counts, 2 migrations were present and 27 tables still had forced RLS: **PASS**. During that test a defect was found and fixed: plain `pg_dump` cannot read tables with forced RLS. An automated test (`server/test/backup.test.ts`) now guards against that regression.
