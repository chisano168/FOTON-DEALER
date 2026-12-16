import 'dotenv/config';
import path from 'node:path';

function bool(v: string | undefined, d: boolean) {
  if (v === undefined || v === '') return d;
  return ['1', 'true', 'yes', 'on'].includes(v.toLowerCase());
}

export const config = {
  env: process.env.NODE_ENV ?? 'development',
  isProd: process.env.NODE_ENV === 'production',
  isTest: process.env.NODE_ENV === 'test',
  port: Number(process.env.PORT ?? 8080),
  /** Listen address. 0.0.0.0 for LAN use; 127.0.0.1 when a reverse proxy on the same host is the only way in. */
  host: process.env.HOST || '0.0.0.0',
  cookieSecure: bool(process.env.COOKIE_SECURE, false),
  trustProxy: process.env.TRUST_PROXY ?? 'false',
  sessionHours: Number(process.env.SESSION_HOURS ?? 12),
  storageDir: path.resolve(process.env.STORAGE_DIR ?? './storage'),
  backupDir: path.resolve(process.env.BACKUP_DIR ?? './backups'),
  pgBinDir: process.env.PG_BIN_DIR ?? '',
  maxUploadMb: Number(process.env.MAX_UPLOAD_MB ?? 15),
  schedulerEnabled: bool(process.env.SCHEDULER_ENABLED, true),
  catalogSourceUrl: process.env.CATALOG_SOURCE_URL ?? 'https://www.cpfoton.co.th/models',
  databaseUrl: process.env.DATABASE_URL ?? '',
};
