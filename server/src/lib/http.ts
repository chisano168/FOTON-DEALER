import { z, type ZodTypeAny } from 'zod';
import { badRequest } from './errors.js';

export function parse<T extends ZodTypeAny>(schema: T, data: unknown): z.infer<T> {
  const r = schema.safeParse(data);
  if (!r.success) {
    throw badRequest('Validation failed', r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  }
  return r.data;
}

export const zDate = z.coerce.date();
export const zOptDate = z.union([z.coerce.date(), z.null()]).optional();
export const zStr = (max = 500) => z.string().trim().max(max);
export const zOptStr = (max = 2000) => z.union([z.string().trim().max(max), z.null()]).optional().transform((v) => (v === '' ? null : v));
export const zId = z.string().uuid();
export const zDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export function paging(q: Record<string, unknown>) {
  const page = Math.max(1, Number(q.page ?? 1) || 1);
  const pageSize = Math.min(200, Math.max(1, Number(q.pageSize ?? 50) || 50));
  return { skip: (page - 1) * pageSize, take: pageSize, page, pageSize };
}

export function qstr(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined;
}

export function normalizeIdent(s: string) {
  return s.trim().toUpperCase().replace(/\s+/g, '');
}
