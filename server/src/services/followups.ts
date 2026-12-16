import type { Tx } from '../db.js';
import { addDays, bkkDate, dateOnly } from '../lib/time.js';
import { getSetting } from './settings.js';

/**
 * Persistent follow-up tasks created by the backend at delivery time
 * (default Day 3/6/9/12/15/30, Asia/Bangkok calendar days). Idempotent.
 */
export async function createFollowUpsForDelivery(tx: Tx, jobId: string, deliveredAt: Date, assignedToId: string | null) {
  const job = await tx.serviceJob.findUniqueOrThrow({ where: { id: jobId } });
  const days = await getSetting(tx, 'followUpDays');
  const base = bkkDate(deliveredAt);
  const created = [];
  for (const d of [...new Set(days)].sort((a, b) => a - b)) {
    const f = await tx.followUp.upsert({
      where: { jobId_dayOffset: { jobId, dayOffset: d } },
      create: { dealerId: job.dealerId, jobId, dayOffset: d, scheduledDate: dateOnly(addDays(base, d)), assignedToId },
      update: {},
    });
    created.push(f);
  }
  return created;
}
