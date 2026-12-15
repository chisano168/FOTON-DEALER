import { execSync } from 'node:child_process';

/**
 * Applies migrations to the dedicated test database (non-destructive).
 * Tests never depend on an empty database: every test creates its own
 * uniquely-coded dealers and asserts only within that scope.
 */
export default async function setup() {
  const url = process.env.TEST_DATABASE_URL ?? 'postgresql://foton_owner:devowner@127.0.0.1:5432/foton_test?schema=public';
  execSync('npx prisma migrate deploy', { stdio: 'pipe', env: { ...process.env, DATABASE_URL: url } });
}
