import express, { type NextFunction, type Request, type Response } from 'express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Prisma } from '@prisma/client';
import { ZodError } from 'zod';
import { MulterError } from 'multer';
import { config } from './config.js';
import { HttpError } from './lib/errors.js';
import { requireAuth, requirePasswordCurrent, sessionMiddleware } from './auth/context.js';
import { authRouter } from './routes/auth.js';
import { adminRouter } from './routes/admin.js';
import { masterRouter } from './routes/master.js';
import { jobsRouter } from './routes/jobs.js';
import { partsRouter } from './routes/parts.js';
import { opsRouter } from './routes/operations.js';
import { analyticsRouter } from './routes/analytics.js';
import { reportsRouter } from './routes/reports.js';
import { catalogRouter } from './routes/catalog.js';
import { systemRouter } from './routes/system.js';
import { prisma } from './db.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  const tp = config.trustProxy;
  app.set('trust proxy', tp === 'true' ? true : tp === 'false' ? false : Number.isNaN(Number(tp)) ? tp : Number(tp));

  app.use(helmet({
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        'img-src': ["'self'", 'data:', 'blob:', 'https:'],
        'style-src': ["'self'", "'unsafe-inline'"],
        'connect-src': ["'self'"],
        'upgrade-insecure-requests': config.cookieSecure ? [] : null,
      },
    },
    crossOriginEmbedderPolicy: false,
    hsts: config.cookieSecure,
  }));
  app.use(express.json({ limit: '2mb' }));
  app.use(cookieParser());

  const apiLimiter = rateLimit({ windowMs: 60_000, limit: config.isTest ? 100000 : 600, standardHeaders: 'draft-7', legacyHeaders: false });
  app.use('/api', apiLimiter);

  app.get('/api/health', async (_req, res) => {
    try { await prisma.$queryRaw`SELECT 1`; res.json({ ok: true, db: 'up', time: new Date().toISOString() }); } catch { res.status(503).json({ ok: false, db: 'down' }); }
  });

  const v1 = express.Router();
  v1.use(sessionMiddleware);
  v1.use('/auth', authRouter);
  v1.use(requireAuth);
  v1.use(requirePasswordCurrent);
  v1.use('/admin', adminRouter);
  v1.use('/master', masterRouter);
  v1.use('/jobs', jobsRouter);
  v1.use('/parts', partsRouter);
  v1.use('/ops', opsRouter);
  v1.use('/analytics', analyticsRouter);
  v1.use('/reports', reportsRouter);
  v1.use('/catalog', catalogRouter);
  v1.use('/system', systemRouter);
  app.use('/api/v1', v1);
  app.use('/api', (_req, res) => res.status(404).json({ error: { code: 'NOT_FOUND', message: 'API route not found' } }));

  // Serve the built web application (single origin → simple cookies & CSRF)
  const here = path.dirname(fileURLToPath(import.meta.url));
  const webDist = [path.resolve(here, '../../web/dist'), path.resolve(here, '../../../web/dist')].find((p) => fs.existsSync(path.join(p, 'index.html')));
  if (webDist) {
    app.use(express.static(webDist, { index: false, maxAge: '7d', setHeaders: (res, p) => { if (p.endsWith('.html') || p.endsWith('sw.js')) res.setHeader('Cache-Control', 'no-cache'); } }));
    app.get(/^\/(?!api\/).*/, (_req, res) => { res.setHeader('Cache-Control', 'no-cache'); res.sendFile(path.join(webDist, 'index.html')); });
  }

  // Error handler: never leak internals
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof HttpError) return res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details } });
    if (err instanceof ZodError) return res.status(400).json({ error: { code: 'BAD_REQUEST', message: 'Validation failed', details: err.issues } });
    if (err instanceof MulterError) return res.status(400).json({ error: { code: 'UPLOAD_ERROR', message: err.code === 'LIMIT_FILE_SIZE' ? `File too large (max ${config.maxUploadMb} MB)` : err.message } });
    if (err instanceof Prisma.PrismaClientKnownRequestError) {
      if (err.code === 'P2002') return res.status(409).json({ error: { code: 'CONFLICT', message: 'A record with the same unique value already exists' } });
      if (err.code === 'P2025') return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Record not found' } });
    }
    if ((err as { type?: string })?.type === 'entity.too.large') return res.status(413).json({ error: { code: 'TOO_LARGE', message: 'Request too large' } });
    if ((err as { type?: string })?.type === 'entity.parse.failed') return res.status(400).json({ error: { code: 'BAD_REQUEST', message: 'Invalid JSON' } });
    const msg = String((err as Error)?.message ?? '');
    if (/row-level security/i.test(msg)) return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Access denied' } });
    if (/immutable/i.test(msg)) return res.status(409).json({ error: { code: 'CONFLICT', message: 'This value cannot be changed' } });
    console.error(`[error] ${req.method} ${req.originalUrl}`, err);
    res.status(500).json({ error: { code: 'INTERNAL', message: 'An unexpected error occurred. Please try again or contact the administrator.' } });
  });
  return app;
}
