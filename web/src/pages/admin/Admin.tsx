import { useNavigate, useParams } from 'react-router-dom';
import { Settings2 } from 'lucide-react';
import { useAuth } from '../../lib/auth';
import { useI18n } from '../../lib/i18n';
import { Empty, PageHeader, Tabs } from '../../components/ui';
import { DealersAdmin } from './Dealers';
import { UsersAdmin, PermissionsAdmin } from './Users';
import { SettingsAdmin, AuditAdmin, BackupsAdmin } from './System';

type Section = 'dealers' | 'users' | 'permissions' | 'settings' | 'audit' | 'backups';

export default function Admin() {
  const { t, pick } = useI18n();
  const { can } = useAuth();
  const nav = useNavigate();
  const params = useParams();
  const all: { key: Section; label: string; perm: string }[] = [
    { key: 'dealers', label: pick('ศูนย์บริการ', 'Dealers'), perm: 'dealer.manage' },
    { key: 'users', label: pick('ผู้ใช้งาน', 'Users'), perm: 'user.manage' },
    { key: 'permissions', label: pick('สิทธิ์ตามบทบาท', 'Role permissions'), perm: 'user.manage' },
    { key: 'settings', label: pick('ตั้งค่าระบบ', 'Settings'), perm: 'settings.manage' },
    { key: 'audit', label: pick('บันทึกการใช้งาน', 'Audit log'), perm: 'audit.view' },
    { key: 'backups', label: pick('สำรองข้อมูล', 'Backups'), perm: 'backup.manage' },
  ];
  const tabs = all.filter((s) => can(s.perm));
  const cur = (tabs.find((s) => s.key === params['*']) ?? tabs[0])?.key;
  return (
    <div>
      <PageHeader title={t('navAdmin')} icon={<Settings2 className="size-5" />} />
      {!cur ? <Empty title={t('errorForbidden')} /> : (
        <>
          <Tabs value={cur} onChange={(k) => nav(`/admin/${k}`)} tabs={tabs.map(({ key, label }) => ({ key, label }))} />
          <div className="mt-4">
            {cur === 'dealers' && <DealersAdmin />}
            {cur === 'users' && <UsersAdmin />}
            {cur === 'permissions' && <PermissionsAdmin />}
            {cur === 'settings' && <SettingsAdmin />}
            {cur === 'audit' && <AuditAdmin />}
            {cur === 'backups' && <BackupsAdmin />}
          </div>
        </>
      )}
    </div>
  );
}
