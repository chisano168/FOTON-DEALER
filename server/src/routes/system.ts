import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { prisma, type Tx } from '../db.js';
import { config } from '../config.js';
import { parse } from '../lib/http.js';
import { badRequest, notFound } from '../lib/errors.js';
import { audit } from '../lib/audit.js';
import { db, requirePerm, type Ctx } from '../auth/context.js';
import { backupDatabase, backupFiles } from '../services/backup.js';
import { runAlertEngine } from '../services/alerts.js';

export const systemRouter = Router();

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: config.maxUploadMb * 1024 * 1024, files: 1 } });

/** Detect type from magic bytes — never trust the browser-supplied MIME type. */
export function sniff(buf: Buffer): { mime: string; ext: string } | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { mime: 'image/jpeg', ext: 'jpg' };
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { mime: 'image/png', ext: 'png' };
  if (buf.length >= 12 && buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP') return { mime: 'image/webp', ext: 'webp' };
  if (buf.length >= 5 && buf.subarray(0, 5).toString() === '%PDF-') return { mime: 'application/pdf', ext: 'pdf' };
  return null;
}

const ENTITY = z.enum(['JOB', 'VEHICLE', 'DIAGNOSIS', 'TASK', 'RO', 'WARRANTY', 'DELIVERY', 'RECEPTION', 'CUSTOM_MODEL']);

async function entityOwner(tx: Tx, ctx: Ctx, type: z.infer<typeof ENTITY>, id: string): Promise<{ dealerId: string; jobId: string | null } | null> {
  const w = { id, dealerId: { in: ctx.dealerIds } };
  switch (type) {
    case 'JOB': case 'RECEPTION': case 'DELIVERY': { const j = await tx.serviceJob.findFirst({ where: w }); return j && { dealerId: j.dealerId, jobId: j.id }; }
    case 'VEHICLE': { const v = await tx.vehicle.findFirst({ where: w }); return v && { dealerId: v.dealerId, jobId: null }; }
    case 'DIAGNOSIS': { const d = await tx.diagnosis.findFirst({ where: w }); return d && { dealerId: d.dealerId, jobId: d.jobId }; }
    case 'TASK': { const t = await tx.repairTask.findFirst({ where: w }); return t && { dealerId: t.dealerId, jobId: t.jobId }; }
    case 'RO': { const r = await tx.fotonRo.findFirst({ where: w }); return r && { dealerId: r.dealerId, jobId: r.jobId }; }
    case 'WARRANTY': { const c = await tx.warrantyClaim.findFirst({ where: w }); return c && { dealerId: c.dealerId, jobId: c.jobId }; }
    case 'CUSTOM_MODEL': { const c = await tx.customModelRequest.findFirst({ where: w }); return c && { dealerId: c.dealerId, jobId: null }; }
  }
}

systemRouter.post('/attachments', requirePerm('attachment.upload'), upload.single('file'), async (req, res) => {
  const ctx = req.ctx!;
  const meta = parse(z.object({ entityType: ENTITY, entityId: z.string().uuid() }), req.body);
  const f = req.file;
  if (!f) throw badRequest('No file uploaded');
  const kind = sniff(f.buffer);
  if (!kind) throw badRequest('Only JPEG, PNG, WEBP images and PDF documents are accepted');
  const a = await db(ctx, async (tx) => {
    const owner = await entityOwner(tx, ctx, meta.entityType, meta.entityId);
    if (!owner) throw notFound();
    const rel = path.join('attachments', owner.dealerId, `${crypto.randomUUID()}.${kind.ext}`);
    const abs = path.join(config.storageDir, rel);
    await fs.mkdir(path.dirname(abs), { recursive: true });
    await fs.writeFile(abs, f.buffer, { mode: 0o640 });
    const safeName = path.basename(f.originalname).replace(/[^\p{L}\p{N}._ -]/gu, '_').slice(0, 120) || `file.${kind.ext}`;
    const a = await tx.attachment.create({ data: { dealerId: owner.dealerId, entityType: meta.entityType, entityId: meta.entityId, jobId: owner.jobId, fileName: safeName, mimeType: kind.mime, size: f.size, storagePath: rel, uploadedById: ctx.user.id } });
    await audit(tx, ctx, { action: 'UPLOAD', entity: 'Attachment', entityId: a.id, dealerId: owner.dealerId, after: { entityType: a.entityType, entityId: a.entityId, fileName: a.fileName, size: a.size } });
    return a;
  });
  res.status(201).json({ id: a.id, fileName: a.fileName, mimeType: a.mimeType, size: a.size, createdAt: a.createdAt });
});

systemRouter.get('/attachments', async (req, res) => {
  const ctx = req.ctx!;
  const q = parse(z.object({ entityType: ENTITY, entityId: z.string().uuid() }), req.query);
  const items = await db(ctx, (tx) => tx.attachment.findMany({ where: { dealerId: { in: ctx.dealerIds }, entityType: q.entityType, entityId: q.entityId, deletedAt: null }, select: { id: true, fileName: true, mimeType: true, size: true, createdAt: true } }));
  res.json({ items });
});

systemRouter.get('/attachments/:id', async (req, res) => {
  const ctx = req.ctx!;
  const a = await db(ctx, (tx) => tx.attachment.findFirst({ where: { id: String(req.params.id), dealerId: { in: ctx.dealerIds }, deletedAt: null } }));
  if (!a) throw notFound();
  const abs = path.resolve(config.storageDir, a.storagePath);
  if (!abs.startsWith(path.resolve(config.storageDir) + path.sep)) throw notFound();
  res.setHeader('Content-Type', a.mimeType);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Content-Disposition', `${a.mimeType.startsWith('image/') || req.query.inline === '1' ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(a.fileName)}`);
  res.send(await fs.readFile(abs));
});

systemRouter.delete('/attachments/:id', requirePerm('attachment.upload'), async (req, res) => {
  const ctx = req.ctx!;
  await db(ctx, async (tx) => {
    const a = await tx.attachment.findFirst({ where: { id: String(req.params.id), dealerId: { in: ctx.dealerIds }, deletedAt: null } });
    if (!a) throw notFound();
    await tx.attachment.update({ where: { id: a.id }, data: { deletedAt: new Date() } });
    await audit(tx, ctx, { action: 'SOFT_DELETE', entity: 'Attachment', entityId: a.id, dealerId: a.dealerId });
  });
  res.json({ ok: true });
});

// ───────── Backups ─────────
systemRouter.get('/backups', requirePerm('backup.manage'), async (_req, res) => {
  const items = await prisma.backupRecord.findMany({ orderBy: { startedAt: 'desc' }, take: 60 });
  res.json({ items: items.map((b) => ({ ...b, size: b.size?.toString() ?? null })) });
});
systemRouter.post('/backups', requirePerm('backup.manage'), async (req, res) => {
  const { kind } = parse(z.object({ kind: z.enum(['DATABASE', 'FILES']) }), req.body);
  const r = kind === 'DATABASE' ? await backupDatabase('MANUAL', req.ctx!.user.id) : await backupFiles('MANUAL', req.ctx!.user.id);
  await prisma.auditLog.create({ data: { actorId: req.ctx!.user.id, actorName: req.ctx!.user.fullName, actorRole: req.ctx!.user.role, action: 'BACKUP_' + kind, entity: 'BackupRecord', entityId: r.record?.id ?? null, ip: req.ctx!.ip } });
  res.status(r.ok ? 201 : 500).json({ ok: r.ok, error: r.ok ? undefined : 'Backup failed — see backup history for details' });
});

// ───────── Alert engine manual run (admin) ─────────
systemRouter.post('/alerts/run', requirePerm('settings.manage'), async (_req, res) => {
  res.json(await runAlertEngine());
});
