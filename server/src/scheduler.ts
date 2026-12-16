import cron from 'node-cron';
import { withSystem } from './db.js';
import { runAlertEngine } from './services/alerts.js';
import { runCatalogSync } from './services/catalog.js';
import { backupDatabase, backupFiles, pruneBackups } from './services/backup.js';
import { getSettings } from './services/settings.js';

const TZ = 'Asia/Bangkok';

/** In-process scheduler (runs inside the single application server). */
export async function startScheduler() {
  const s = await withSystem((tx) => getSettings(tx));
  const safe = (name: string, fn: () => Promise<unknown>) => async () => {
    try { const r = await fn(); console.log(`[scheduler] ${name} ok`, r ?? ''); } catch (e) { console.error(`[scheduler] ${name} failed`, e); }
  };
  // Alerts every 15 minutes, plus at startup; daily rollover just after midnight Bangkok time.
  cron.schedule('*/15 * * * *', safe('alerts', () => runAlertEngine()), { timezone: TZ });
  cron.schedule('1 0 * * *', safe('alerts-midnight', () => runAlertEngine()), { timezone: TZ });
  setTimeout(safe('alerts-startup', () => runAlertEngine()), 5000);
  if (s.catalogSync.enabled && cron.validate(s.catalogSync.cron)) cron.schedule(s.catalogSync.cron, safe('catalog-sync', () => runCatalogSync(null, 'SCHEDULED')), { timezone: TZ });
  if (s.backup.enabled && cron.validate(s.backup.cron)) {
    cron.schedule(s.backup.cron, safe('backup', async () => ({ db: (await backupDatabase('SCHEDULED')).ok, files: (await backupFiles('SCHEDULED')).ok, pruned: await pruneBackups() })), { timezone: TZ });
  }
  console.log('[scheduler] started (timezone Asia/Bangkok)');
}
