import type { Tx } from '../db.js';
import { getSetting } from './settings.js';

const STOP = new Set(['the', 'and', 'with', 'when', 'not', 'is', 'a', 'of', 'ที่', 'และ', 'มี', 'ไม่', 'เป็น', 'ได้', 'ให้']);
function tokens(s: string | null | undefined): Set<string> {
  if (!s) return new Set();
  return new Set(
    s.toLowerCase().normalize('NFKC').split(/[^\p{L}\p{N}]+/u).filter((t) => t.length >= 2 && !STOP.has(t)),
  );
}
export function jaccard(a: Set<string>, b: Set<string>) {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const t of a) if (b.has(t)) inter++;
  return inter / (a.size + b.size - inter);
}

/**
 * Flag possible repeat repairs. Creates CANDIDATE records only; an authorized
 * user must confirm. Same vehicle (VIN record) within the configured window,
 * scored on complaint category / text, failed component, root cause and parts.
 */
export async function detectRepeatCandidates(tx: Tx, jobId: string) {
  const job = await tx.serviceJob.findUniqueOrThrow({ where: { id: jobId }, include: { diagnoses: true, tasks: true, ros: { include: { lines: true } } } });
  if (job.status === 'DRAFT') return [];
  const windowDays = await getSetting(tx, 'repeatWindowDays');
  const since = new Date(job.receivedAt.getTime() - windowDays * 86400000);
  const prev = await tx.serviceJob.findMany({
    where: { vehicleId: job.vehicleId, id: { not: job.id }, status: 'DELIVERED', deliveredAt: { gte: since, lte: job.receivedAt } },
    include: { diagnoses: true, tasks: true, ros: { include: { lines: true } } },
  });
  const out = [];
  const curComponents = new Set(job.diagnoses.map((d) => d.failedComponent?.toLowerCase().trim()).filter(Boolean) as string[]);
  const curRoot = tokens(job.diagnoses.map((d) => d.rootCause).join(' '));
  const curParts = new Set(job.ros.flatMap((r) => r.lines.map((l) => l.partNumber.toUpperCase())));
  const curText = tokens(job.complaint);
  for (const p of prev) {
    const reasons: string[] = ['SAME_VEHICLE_WITHIN_WINDOW'];
    let score = 0.3;
    if (job.complaintCategory && job.complaintCategory === p.complaintCategory) { score += 0.25; reasons.push('SAME_COMPLAINT_CATEGORY'); }
    const sim = jaccard(curText, tokens(p.complaint));
    if (sim >= 0.3) { score += 0.2; reasons.push(`SIMILAR_COMPLAINT_${Math.round(sim * 100)}%`); }
    const prevComponents = new Set(p.diagnoses.map((d) => d.failedComponent?.toLowerCase().trim()).filter(Boolean) as string[]);
    if ([...curComponents].some((c) => prevComponents.has(c))) { score += 0.3; reasons.push('SAME_FAILED_COMPONENT'); }
    if (jaccard(curRoot, tokens(p.diagnoses.map((d) => d.rootCause).join(' '))) >= 0.3) { score += 0.2; reasons.push('SIMILAR_ROOT_CAUSE'); }
    const prevParts = new Set(p.ros.flatMap((r) => r.lines.map((l) => l.partNumber.toUpperCase())));
    if ([...curParts].some((x) => prevParts.has(x))) { score += 0.2; reasons.push('SAME_PART_NUMBER'); }
    if (score >= 0.5) {
      const c = await tx.repeatRepairCandidate.upsert({
        where: { jobId_previousJobId: { jobId: job.id, previousJobId: p.id } },
        create: { dealerId: job.dealerId, jobId: job.id, previousJobId: p.id, reasons, score: Math.min(1, score) },
        // Re-score but never override a human decision
        update: { reasons, score: Math.min(1, score) },
      });
      out.push(c);
    }
  }
  return out;
}
