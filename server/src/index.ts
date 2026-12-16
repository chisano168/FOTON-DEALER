import { createApp } from './app.js';
import { config } from './config.js';
import { prisma } from './db.js';
import { setPermissionMatrix } from './auth/permissions.js';
import { startScheduler } from './scheduler.js';

async function main() {
  if (!config.databaseUrl) throw new Error('DATABASE_URL is not set');
  const su = await prisma.$queryRaw<{ rolsuper: boolean; rolbypassrls: boolean }[]>`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`;
  if (su[0]?.rolsuper || su[0]?.rolbypassrls) {
    console.error('[security] The database role is a superuser or has BYPASSRLS. Row-Level Security would not isolate dealers. Use a dedicated application role.');
    if (config.isProd) process.exit(1);
  }
  setPermissionMatrix(await prisma.rolePermission.findMany());
  const app = createApp();
  app.listen(config.port, config.host, () => console.log(`FOTON SERVICE COMMAND listening on ${config.host}:${config.port} (${config.env})`));
  if (config.schedulerEnabled) await startScheduler();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
