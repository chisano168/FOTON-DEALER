import { spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from '../config.js';
import { withSystem } from '../db.js';
import { getSetting } from './settings.js';

const bin = (name: string) => (config.pgBinDir ? path.join(config.pgBinDir, name) : name);

function run(cmd: string, args: string[], env: NodeJS.ProcessEnv = {}): Promise<{ code: number; stderr: string; stdout: string }> {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { env: { ...process.env, ...env } });
    let stderr = '', stdout = '';
    p.stdout.on('data', (d) => (stdout += d.toString()));
    p.stderr.on('data', (d) => (stderr += d.toString()));
    p.on('error', (e) => resolve({ code: -1, stderr: String(e), stdout }));
    p.on('close', (code) => resolve({ code: code ?? -1, stderr, stdout }));
  });
}

/** Connection URL without the Prisma-specific ?schema= parameter. */
function pgUrl() {
  const u = new URL(config.databaseUrl);
  u.searchParams.delete('schema');
  return u.toString();
}

async function sha256File(file: string) {
  const h = crypto.createHash('sha256');
  await new Promise<void>((res, rej) => fs.createReadStream(file).on('data', (c) => h.update(c)).on('end', () => res()).on('error', rej));
  return h.digest('hex');
}

const stamp = () => new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 19).replace(/[:T]/g, '-');

/** pg_dump custom-format backup + structural verification (pg_restore --list). */
export async function backupDatabase(trigger: 'SCHEDULED' | 'MANUAL', userId?: string) {
  await fsp.mkdir(config.backupDir, { recursive: true });
  const rec = await withSystem((tx) => tx.backupRecord.create({ data: { kind: 'DATABASE', trigger, status: 'RUNNING', startedById: userId ?? null } }));
  const file = path.join(config.backupDir, `foton-db-${stamp()}.dump`);
  // Tables use FORCE ROW LEVEL SECURITY, so even the owner is filtered. Dump with row security
  // enabled and the system-scope flag set for this session only, so every dealer's rows are included.
  const r = await run(bin('pg_dump'), ['--enable-row-security', '--format=custom', '--no-owner', '--file', file, pgUrl()], { PGOPTIONS: '-c app.bypass_rls=on' });
  if (r.code !== 0) {
    await withSystem((tx) => tx.backupRecord.update({ where: { id: rec.id }, data: { status: 'FAILED', finishedAt: new Date(), error: r.stderr.slice(0, 2000) } }));
    return { ok: false, error: r.stderr };
  }
  const size = (await fsp.stat(file)).size;
  const checksum = await sha256File(file);
  const v = await run(bin('pg_restore'), ['--list', file]);
  const tables = (v.stdout.match(/ TABLE DATA /g) ?? []).length;
  const verify = v.code === 0 ? `Archive readable by pg_restore; ${tables} table-data entries. Full restore test required to prove recoverability (see docs/BACKUP_RESTORE.md).` : `pg_restore --list failed: ${v.stderr.slice(0, 500)}`;
  const done = await withSystem((tx) => tx.backupRecord.update({ where: { id: rec.id }, data: { status: v.code === 0 ? 'SUCCESS' : 'FAILED', finishedAt: new Date(), filePath: file, size: BigInt(size), checksum, verifiedAt: new Date(), verifyResult: verify } }));
  return { ok: v.code === 0, record: done };
}

/** tar.gz of uploaded attachments and generated reports (database dumps do not include files). */
export async function backupFiles(trigger: 'SCHEDULED' | 'MANUAL', userId?: string) {
  await fsp.mkdir(config.backupDir, { recursive: true });
  await fsp.mkdir(config.storageDir, { recursive: true });
  const rec = await withSystem((tx) => tx.backupRecord.create({ data: { kind: 'FILES', trigger, status: 'RUNNING', startedById: userId ?? null } }));
  const file = path.join(config.backupDir, `foton-files-${stamp()}.tar.gz`);
  const r = await run('tar', ['-czf', file, '-C', path.dirname(config.storageDir), path.basename(config.storageDir)]);
  if (r.code !== 0) {
    await withSystem((tx) => tx.backupRecord.update({ where: { id: rec.id }, data: { status: 'FAILED', finishedAt: new Date(), error: r.stderr.slice(0, 2000) } }));
    return { ok: false, error: r.stderr };
  }
  const v = await run('tar', ['-tzf', file]);
  const count = v.stdout.split('\n').filter(Boolean).length;
  const size = (await fsp.stat(file)).size;
  const checksum = await sha256File(file);
  const done = await withSystem((tx) => tx.backupRecord.update({ where: { id: rec.id }, data: { status: v.code === 0 ? 'SUCCESS' : 'FAILED', finishedAt: new Date(), filePath: file, size: BigInt(size), checksum, verifiedAt: new Date(), verifyResult: v.code === 0 ? `Archive readable; ${count} entries.` : v.stderr.slice(0, 500) } }));
  return { ok: v.code === 0, record: done };
}

export async function pruneBackups() {
  const { retentionDays } = await withSystem((tx) => getSetting(tx, 'backup'));
  const cutoff = Date.now() - retentionDays * 86400000;
  const old = await withSystem((tx) => tx.backupRecord.findMany({ where: { startedAt: { lt: new Date(cutoff) }, filePath: { not: null } } }));
  for (const b of old) {
    if (b.filePath && path.resolve(b.filePath).startsWith(path.resolve(config.backupDir))) await fsp.rm(b.filePath, { force: true });
    await withSystem((tx) => tx.backupRecord.update({ where: { id: b.id }, data: { filePath: null, verifyResult: `${b.verifyResult ?? ''} [file pruned by retention policy]` } }));
  }
  return old.length;
}
