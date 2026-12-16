import type { Tx } from '../db.js';
import type { Ctx } from '../auth/context.js';

const SECRET_KEYS = /password|pin|hash|token|secret|signature/i;

function scrub(v: unknown): unknown {
  if (v === null || v === undefined) return v;
  if (Array.isArray(v)) return v.map(scrub);
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'bigint') return v.toString();
  if (typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
      out[k] = SECRET_KEYS.test(k) ? '[redacted]' : scrub(val);
    }
    return out;
  }
  return v;
}

export async function audit(
  tx: Tx,
  ctx: Ctx | null,
  e: { action: string; entity: string; entityId?: string | null; dealerId?: string | null; before?: unknown; after?: unknown },
) {
  await tx.auditLog.create({
    data: {
      actorId: ctx?.user.id ?? null,
      actorName: ctx?.user.fullName ?? 'SYSTEM',
      actorRole: ctx?.user.role ?? 'SYSTEM',
      dealerId: e.dealerId ?? null,
      action: e.action,
      entity: e.entity,
      entityId: e.entityId ?? null,
      before: (scrub(e.before) ?? undefined) as never,
      after: (scrub(e.after) ?? undefined) as never,
      ip: ctx?.ip ?? null,
    },
  });
}
