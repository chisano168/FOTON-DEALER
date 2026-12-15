import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    environment: 'node',
    globalSetup: ['./test/global-setup.ts'],
    fileParallelism: false,
    testTimeout: 30000,
    hookTimeout: 60000,
    env: {
      NODE_ENV: 'test',
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgresql://foton_owner:devowner@127.0.0.1:5432/foton_test?schema=public',
      STORAGE_DIR: './storage-test',
      BACKUP_DIR: './backups-test',
      SCHEDULER_ENABLED: 'false',
      COOKIE_SECURE: 'false',
    },
  },
});
