import type { Role } from '@prisma/client';

export const PERMISSIONS = [
  'dealer.manage', 'user.manage', 'settings.manage', 'audit.view', 'backup.manage',
  'catalog.manage', 'model.review', 'dealer.switch',
  'regional.view', 'briefing.view',
  'job.view', 'job.create', 'job.update', 'job.status', 'job.cancel',
  'diagnosis.write', 'repair.write', 'delay.write',
  'parts.view', 'parts.write',
  'warranty.view', 'warranty.write',
  'qc.write', 'qc.override', 'delivery.write',
  'followup.view', 'followup.write',
  'repeat.review',
  'customer.view', 'customer.write', 'vehicle.view', 'vehicle.write',
  'alert.view', 'alert.ack', 'alert.close',
  'action.view', 'action.manage', 'action.update',
  'report.generate', 'report.view',
  'dashboard.customize', 'attachment.upload',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const ALL = [...PERMISSIONS];
const READ_OPS: Permission[] = ['job.view', 'parts.view', 'warranty.view', 'followup.view', 'customer.view', 'vehicle.view', 'alert.view', 'action.view', 'report.view'];

export const DEFAULT_ROLE_PERMISSIONS: Record<Role, Permission[]> = {
  SUPER_ADMIN: ALL,
  REGIONAL_SERVICE_MANAGER: [
    ...READ_OPS, 'regional.view', 'briefing.view', 'dealer.switch', 'model.review', 'repeat.review',
    'alert.ack', 'alert.close', 'action.manage', 'action.update', 'report.generate', 'dashboard.customize', 'audit.view',
  ],
  REGIONAL_VIEWER: [...READ_OPS, 'regional.view', 'briefing.view', 'dealer.switch', 'dashboard.customize'],
  DEALER_PRINCIPAL: [...READ_OPS, 'alert.ack', 'action.update', 'report.generate', 'dashboard.customize', 'customer.write', 'vehicle.write'],
  DEALER_SERVICE_MANAGER: [
    ...READ_OPS, 'job.create', 'job.update', 'job.status', 'job.cancel', 'diagnosis.write', 'repair.write', 'delay.write',
    'parts.write', 'warranty.write', 'qc.write', 'qc.override', 'delivery.write', 'followup.write', 'repeat.review',
    'customer.write', 'vehicle.write', 'alert.ack', 'alert.close', 'action.update', 'report.generate', 'dashboard.customize', 'attachment.upload',
  ],
  SERVICE_ADVISOR: [
    ...READ_OPS, 'job.create', 'job.update', 'job.status', 'delay.write', 'delivery.write', 'followup.write',
    'customer.write', 'vehicle.write', 'alert.ack', 'action.update', 'attachment.upload',
  ],
  WORKSHOP_SUPERVISOR: [
    ...READ_OPS, 'job.update', 'job.status', 'diagnosis.write', 'repair.write', 'delay.write', 'qc.write',
    'alert.ack', 'action.update', 'attachment.upload',
  ],
  TECHNICIAN: ['job.view', 'vehicle.view', 'customer.view', 'parts.view', 'job.status', 'diagnosis.write', 'repair.write', 'attachment.upload', 'alert.view'],
  PARTS_OFFICER: ['job.view', 'vehicle.view', 'customer.view', 'parts.view', 'parts.write', 'alert.view', 'alert.ack', 'action.view', 'action.update', 'attachment.upload'],
  WARRANTY_OFFICER: ['job.view', 'vehicle.view', 'customer.view', 'parts.view', 'warranty.view', 'warranty.write', 'alert.view', 'alert.ack', 'action.view', 'action.update', 'attachment.upload'],
};

export const REGIONAL_ROLES: Role[] = ['SUPER_ADMIN', 'REGIONAL_SERVICE_MANAGER', 'REGIONAL_VIEWER'];
export const DEALER_ROLES: Role[] = ['DEALER_PRINCIPAL', 'DEALER_SERVICE_MANAGER', 'SERVICE_ADVISOR', 'WORKSHOP_SUPERVISOR', 'TECHNICIAN', 'PARTS_OFFICER', 'WARRANTY_OFFICER'];
export const isRegionalRole = (r: Role) => REGIONAL_ROLES.includes(r);

// Cached permission matrix (reloaded after admin edits)
let matrix: Map<Role, Set<string>> | null = null;
export function setPermissionMatrix(rows: { role: Role; permission: string }[]) {
  const m = new Map<Role, Set<string>>();
  for (const r of rows) {
    if (!m.has(r.role)) m.set(r.role, new Set());
    m.get(r.role)!.add(r.permission);
  }
  matrix = m;
}
export function permissionsFor(role: Role): Set<string> {
  if (role === 'SUPER_ADMIN') return new Set(ALL);
  if (matrix) return matrix.get(role) ?? new Set();
  return new Set(DEFAULT_ROLE_PERMISSIONS[role]);
}
