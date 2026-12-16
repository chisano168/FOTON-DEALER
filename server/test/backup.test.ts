import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { dealerSetup, receive, newVehicle, sys } from './helpers.js';
import { backupDatabase } from '../src/services/backup.js';

const hasPgDump = spawnSync('pg_dump', ['--version']).status === 0;

describe.skipIf(!hasPgDump)('Database backup', () => {
  it('includes every dealer\'s rows despite forced Row-Level Security', async () => {
    const S = await dealerSetup();
    const j = await receive(S.c, (await newVehicle(S.c)).id);
    const total = await sys((tx) => tx.serviceJob.count());
    const r = await backupDatabase('MANUAL');
    expect(r.ok).toBe(true);
    const file = r.record!.filePath!;
    const data = spawnSync('pg_restore', ['--data-only', '-t', 'service_jobs', '-f', '-', file], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    expect(data.status).toBe(0);
    const block = data.stdout.split(/^COPY [^\n]*\n/m)[1]!.split(/^\\\.$/m)[0]!;
    const rows = block.split('\n').filter(Boolean);
    expect(rows.length).toBe(total);
    expect(block).toContain(j.id);
  });
});
