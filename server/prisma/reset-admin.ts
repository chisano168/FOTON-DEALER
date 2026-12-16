/**
 * Emergency administrator recovery — run on the server only (shell access is the authorization).
 * Sets a new temporary password for a Super Admin, unlocks the account, ends its sessions,
 * forces a password change at next login, and writes an audit entry. Prints nothing secret.
 *   RESET_USERNAME=admin RESET_PASSWORD='<temporary-strong-password>' npm run admin:reset -w server
 */
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { hashSecret } from '../src/auth/crypto.js';

const prisma = new PrismaClient();

async function main() {
  const username = (process.env.RESET_USERNAME ?? '').trim().toLowerCase();
  const password = process.env.RESET_PASSWORD ?? '';
  if (!username) throw new Error('Set RESET_USERNAME');
  if (password.length < 10 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) throw new Error('RESET_PASSWORD needs at least 10 characters with letters and digits');
  const user = await prisma.user.findUnique({ where: { username } });
  if (!user || user.role !== 'SUPER_ADMIN') throw new Error(`No Super Admin named "${username}"`);
  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: user.id },
      data: { passwordHash: await hashSecret(password), mustChangePassword: true, failedLogins: 0, lockedUntil: null, active: true },
    });
    await tx.session.deleteMany({ where: { userId: user.id } });
    await tx.auditLog.create({ data: { actorName: 'server console', actorRole: 'SYSTEM', action: 'ADMIN_PASSWORD_RESET_CONSOLE', entity: 'User', entityId: user.id } });
  });
  console.log(`Temporary password set for "${username}". It must be changed at the next login.`);
}

main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); }).finally(() => prisma.$disconnect());
