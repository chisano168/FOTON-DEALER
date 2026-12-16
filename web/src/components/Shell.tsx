import { useEffect, useRef, useState, type ReactNode } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import {
  Bell, BarChart3, Boxes, Building2, Car, ChevronDown, ClipboardList, Columns3, FileText, Gauge, Hourglass, KeyRound,
  ListChecks, LogOut, Menu, Moon, PhoneCall, Plus, Repeat2, Search, Settings2, ShieldCheck, Sun, Truck, Users, Wrench, X,
  BookOpen, Sparkles, ShieldAlert, Library, Type, Wind, WifiOff, Clock3, ChevronRight, PanelLeftClose, PanelLeftOpen,
} from 'lucide-react';
import { api, qs } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useI18n, ROLES, type Key } from '../lib/i18n';
import { relTime } from '../lib/format';
import { Badge, Button, Checkbox, Modal, useDebounced } from './ui';
import { ChangePasswordForm } from '../pages/Login';
import { Logo, LogoMark } from './Logo';

interface NavItem { to: string; label: Key; icon: ReactNode; perm?: string; regional?: boolean; dealerOnly?: boolean; end?: boolean }
interface NavGroup { label: Key; items: NavItem[] }

const I = (C: typeof Gauge) => <C className="size-[18px]" />;
const NAV: NavGroup[] = [
  { label: 'grpOverview', items: [
    { to: '/', label: 'navCommand', icon: I(Gauge), perm: 'job.view', end: true },
    { to: '/briefing', label: 'navBriefing', icon: I(Sparkles), perm: 'briefing.view' },
    { to: '/alerts', label: 'navAlerts', icon: I(ShieldAlert), perm: 'alert.view' },
    { to: '/actions', label: 'navActions', icon: I(ListChecks), perm: 'action.view' },
    { to: '/reports', label: 'navReports', icon: I(FileText), perm: 'report.view' },
  ] },
  { label: 'grpWorkshop', items: [
    { to: '/jobs', label: 'navJobs', icon: I(ClipboardList), perm: 'job.view', end: true },
    { to: '/board', label: 'navKanban', icon: I(Columns3), perm: 'job.view' },
    { to: '/aging', label: 'navAging', icon: I(Hourglass), perm: 'job.view' },
    { to: '/delays', label: 'navDelays', icon: I(Clock3), perm: 'job.view' },
    { to: '/parts', label: 'navParts', icon: I(Boxes), perm: 'parts.view' },
    { to: '/warranty', label: 'navWarranty', icon: I(ShieldCheck), perm: 'warranty.view' },
    { to: '/technicians', label: 'navTechnicians', icon: I(Wrench), perm: 'job.view' },
  ] },
  { label: 'grpCustomer', items: [
    { to: '/followups', label: 'navFollowUps', icon: I(PhoneCall), perm: 'followup.view' },
    { to: '/repeats', label: 'navRepeats', icon: I(Repeat2), perm: 'job.view' },
    { to: '/customers', label: 'navCustomers', icon: I(Users), perm: 'customer.view' },
    { to: '/vehicles', label: 'navVehicles', icon: I(Car), perm: 'vehicle.view' },
    { to: '/fleet', label: 'navFleet', icon: I(Truck), perm: 'customer.view' },
    { to: '/models', label: 'navModels', icon: I(BarChart3), perm: 'job.view' },
  ] },
  { label: 'grpSystem', items: [
    { to: '/model-review', label: 'navModelReview', icon: I(BookOpen), perm: 'model.review' },
    { to: '/catalog', label: 'navCatalog', icon: I(Library), perm: 'catalog.manage' },
    { to: '/admin', label: 'navAdmin', icon: I(Settings2), perm: '__admin' },
  ] },
];
const ADMIN_PERMS = ['dealer.manage', 'user.manage', 'settings.manage', 'audit.view', 'backup.manage'];

function useNavVisible() {
  const { can } = useAuth();
  return (it: NavItem) => (it.perm === '__admin' ? ADMIN_PERMS.some(can) : !it.perm || can(it.perm));
}

/** Short menu labels — page titles keep their full names. */
const SHORT: Record<string, [string, string]> = {
  '/': ['ภาพรวม', 'Overview'], '/briefing': ['สรุปวันนี้', 'Briefing'], '/alerts': ['แจ้งเตือน', 'Alerts'], '/actions': ['งานสั่งการ', 'Actions'],
  '/reports': ['รายงาน', 'Reports'], '/jobs': ['งานซ่อม', 'Jobs'], '/board': ['บอร์ด', 'Board'], '/aging': ['อายุงาน', 'Aging'],
  '/delays': ['ความล่าช้า', 'Delays'], '/parts': ['อะไหล่ & RO', 'Parts & RO'], '/warranty': ['รับประกัน', 'Warranty'], '/technicians': ['ช่าง', 'Technicians'],
  '/followups': ['ติดตามลูกค้า', 'Follow-ups'], '/repeats': ['ซ่อมซ้ำ', 'Repeats'], '/customers': ['ลูกค้า', 'Customers'], '/vehicles': ['รถ', 'Vehicles'],
  '/fleet': ['กองรถ', 'Fleets'], '/models': ['รุ่นรถ', 'Models'], '/model-review': ['รุ่นรอตรวจ', 'Model review'], '/catalog': ['แคตตาล็อก', 'Catalog'], '/admin': ['ตั้งค่าระบบ', 'Settings'],
};

function Sidebar({ onNavigate, collapsed }: { onNavigate?: () => void; collapsed?: boolean }) {
  const { t, lang } = useI18n();
  const visible = useNavVisible();
  const { me, can } = useAuth();
  const loc = useLocation();
  const alerts = useQuery({ queryKey: ['alert-count'], queryFn: () => api.get(`/ops/alerts${qs({ resolution: 'OPEN', pageSize: 1 })}`), enabled: !!me?.permissions.includes('alert.view'), refetchInterval: 120_000 });
  const [closed, setClosed] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem('fsc.navClosed') ?? '["grpCustomer","grpSystem"]'); } catch { return []; } });
  const toggle = (g: string) => setClosed((c) => { const n = c.includes(g) ? c.filter((x) => x !== g) : [...c, g]; localStorage.setItem('fsc.navClosed', JSON.stringify(n)); return n; });
  const isActive = (it: NavItem) => (it.end ? loc.pathname === it.to : loc.pathname === it.to || loc.pathname.startsWith(it.to + '/'));
  const label = (it: NavItem) => SHORT[it.to]?.[lang === 'th' ? 0 : 1] ?? t(it.label);
  return (
    <nav className="scroll-thin flex-1 overflow-y-auto px-3 pb-6" aria-label="main">
      {can('job.create') && (
        <NavLink to="/jobs/new" onClick={onNavigate} title={t('navNewJob')}
          className={clsx('clip-cut-sm mb-4 mt-1 flex items-center justify-center gap-2 bg-brand-grad font-display font-bold uppercase text-white transition hover:brightness-110', collapsed ? 'size-11 mx-auto' : 'h-11 px-4 text-[13px] tracking-wide')}>
          <Plus className="size-[18px]" />{!collapsed && t('navNewJob')}
        </NavLink>
      )}
      {NAV.map((g) => {
        const items = g.items.filter(visible);
        if (!items.length) return null;
        const open = collapsed || !closed.includes(g.label) || items.some(isActive);
        return (
          <div key={g.label} className="mt-3 first:mt-0">
            {!collapsed && (
              <button onClick={() => toggle(g.label)} className="mb-1 flex w-full items-center gap-1 rounded-md px-3 py-1 text-[10.5px] font-semibold uppercase tracking-[0.16em] text-white/35 hover:text-white/60">
                {t(g.label)}<ChevronRight className={clsx('ml-auto size-3.5 transition-transform', open && 'rotate-90')} />
              </button>
            )}
            {open && items.map((it) => {
              const count = it.to === '/alerts' ? alerts.data?.total ?? 0 : 0;
              return (
                <NavLink key={it.to} to={it.to} end={it.end} onClick={onNavigate} title={collapsed ? label(it) : undefined}
                  className={({ isActive: a }) => clsx('group relative mb-0.5 flex items-center gap-3 rounded-xl text-[14px] font-medium transition-all',
                    collapsed ? 'mx-auto size-11 justify-center' : 'px-3 py-2',
                    a ? 'bg-gradient-to-r from-white/[0.10] to-white/[0.02] text-white' : 'text-white/60 hover:bg-white/[0.05] hover:text-white')}>
                  {({ isActive: a }) => (<>
                    {a && <span className="absolute left-1 top-1/2 h-5 w-[4px] -translate-y-1/2 -skew-x-[14deg] rounded-[1px] bg-brand shadow-[0_0_12px_var(--brand)]" />}
                    <span className={clsx('transition-colors', a ? 'text-brand-2' : '')}>{it.icon}</span>
                    {!collapsed && <span className="flex-1 truncate">{label(it)}</span>}
                    {count > 0 && (collapsed
                      ? <span className="absolute right-1.5 top-1.5 size-2 rounded-full bg-crit ring-2 ring-midnight" />
                      : <span className="rounded-full bg-crit/90 px-1.5 text-[11px] font-bold text-white tabular">{count}</span>)}
                  </>)}
                </NavLink>
              );
            })}
          </div>
        );
      })}
    </nav>
  );
}

function GlobalSearch() {
  const { t, lang } = useI18n();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const dq = useDebounced(q.trim(), 250);
  const nav = useNavigate();
  const box = useRef<HTMLDivElement>(null);
  const r = useQuery({ queryKey: ['search', dq], queryFn: () => api.get(`/analytics/search${qs({ q: dq })}`), enabled: dq.length >= 2 });
  useEffect(() => {
    const h = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const k = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key === 'k') { e.preventDefault(); box.current?.querySelector('input')?.focus(); } };
    document.addEventListener('mousedown', h); window.addEventListener('keydown', k);
    return () => { document.removeEventListener('mousedown', h); window.removeEventListener('keydown', k); };
  }, []);
  const results: { type: string; id: string; title: string; subtitle: string; link: string }[] = r.data?.results ?? [];
  const TYPE: Record<string, [string, string]> = { job: ['งาน', 'Job'], vehicle: ['รถ', 'Vehicle'], customer: ['ลูกค้า', 'Customer'], ro: ['FOTON RO', 'FOTON RO'], po: ['PO', 'PO'], warranty: ['รับประกัน', 'Warranty'] };
  return (
    <div ref={box} className="relative w-full max-w-xl">
      <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-ink-3" />
      <input value={q} onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} placeholder={t('searchHint')}
        className="h-10 w-full rounded-full border border-line/80 bg-surface-2/80 pl-10 pr-16 text-sm text-ink placeholder:text-ink-3 transition focus:border-brand focus:bg-surface focus:outline-none focus:ring-4 focus:ring-brand/12" aria-label={t('search')} />
      <kbd className="pointer-events-none absolute right-3 top-1/2 hidden -translate-y-1/2 rounded-md border border-line bg-surface px-1.5 py-0.5 text-[10px] font-semibold text-ink-3 sm:block">⌘K</kbd>
      {open && dq.length >= 2 && (
        <div className="absolute left-0 right-0 top-12 z-40 max-h-[60vh] overflow-y-auto rounded-xl border border-line bg-surface p-1.5 shadow-xl animate-fade-up scroll-thin">
          {r.isLoading && <p className="p-3 text-sm text-ink-2">{t('loading')}</p>}
          {!r.isLoading && !results.length && <p className="p-3 text-sm text-ink-2">{t('noData')}</p>}
          {results.map((x) => (
            <button key={`${x.type}-${x.id}`} onClick={() => { setOpen(false); setQ(''); nav(x.link); }} className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left hover:bg-surface-2">
              <Badge tone="brand" className="w-20 justify-center">{TYPE[x.type]?.[lang === 'th' ? 0 : 1] ?? x.type}</Badge>
              <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold text-ink">{x.title}</span><span className="block truncate text-xs text-ink-2">{x.subtitle}</span></span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function Popover({ button, children, align = 'right', width = 'w-80' }: { button: (toggle: () => void, open: boolean) => ReactNode; children: (close: () => void) => ReactNode; align?: 'left' | 'right'; width?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const h = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, []);
  return (
    <div ref={ref} className="relative">
      {button(() => setOpen((o) => !o), open)}
      {open && <div className={clsx('absolute top-12 z-40 rounded-xl border border-line bg-surface p-2 shadow-xl animate-fade-up', width, align === 'right' ? 'right-0' : 'left-0')}>{children(() => setOpen(false))}</div>}
    </div>
  );
}

function Notifications() {
  const { t, lang } = useI18n();
  const nav = useNavigate();
  const qc = useQueryClient();
  const n = useQuery({ queryKey: ['notifications'], queryFn: () => api.get('/ops/notifications'), refetchInterval: 60_000 });
  const items: { id: string; title: string; body: string | null; link: string | null; readAt: string | null; createdAt: string }[] = n.data?.items ?? [];
  const markAll = async () => { await api.post('/ops/notifications/read', {}); await qc.invalidateQueries({ queryKey: ['notifications'] }); };
  return (
    <Popover width="w-[min(92vw,380px)]" button={(toggle) => (
      <button onClick={toggle} className="relative grid size-10 place-items-center rounded-xl text-ink-2 hover:bg-surface-2 hover:text-ink" aria-label={t('notifications')}>
        <Bell className="size-5" />
        {(n.data?.unread ?? 0) > 0 && <span className="absolute right-1.5 top-1.5 min-w-4 rounded-full bg-crit px-1 text-center text-[10px] font-bold leading-4 text-white tabular">{n.data.unread > 99 ? '99+' : n.data.unread}</span>}
      </button>
    )}>
      {(close) => (
        <div>
          <div className="flex items-center justify-between px-2 pb-2">
            <p className="text-sm font-bold text-ink">{t('notifications')}</p>
            <Button size="sm" variant="ghost" onClick={markAll}>{t('markAllRead')}</Button>
          </div>
          <div className="scroll-thin max-h-[60vh] overflow-y-auto">
            {!items.length && <p className="p-4 text-center text-sm text-ink-2">{t('noData')}</p>}
            {items.map((x) => (
              <button key={x.id} onClick={async () => { close(); if (!x.readAt) { await api.post('/ops/notifications/read', { ids: [x.id] }); void qc.invalidateQueries({ queryKey: ['notifications'] }); } if (x.link) nav(x.link); }}
                className="flex w-full gap-2.5 rounded-lg px-2 py-2 text-left hover:bg-surface-2">
                <span className={clsx('mt-1.5 size-2 shrink-0 rounded-full', x.readAt ? 'bg-transparent' : 'bg-brand')} />
                <span className="min-w-0 flex-1">
                  <span className={clsx('block text-sm', x.readAt ? 'text-ink-2' : 'font-semibold text-ink')}>{x.title}</span>
                  {x.body && <span className="block truncate text-xs text-ink-2">{x.body}</span>}
                  <span className="block text-xs text-ink-3">{relTime(x.createdAt, lang)}</span>
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </Popover>
  );
}

function DealerSwitcher() {
  const { me, switchDealer, activeDealer } = useAuth();
  const { t, pick } = useI18n();
  const [busy, setBusy] = useState(false);
  if (!me) return null;
  if (!me.isRegional) {
    return activeDealer ? (
      <div className="hidden items-center gap-2 rounded-xl border border-line px-3 py-1.5 md:flex">
        <span className="size-2.5 rounded-full" style={{ background: activeDealer.themeColor }} />
        <span className="max-w-[220px] truncate text-sm font-semibold text-ink">{pick(activeDealer.name, activeDealer.nameEn)}</span>
      </div>
    ) : null;
  }
  return (
    <label className="relative hidden md:block">
      <Building2 className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-3" />
      <select disabled={busy} value={me.activeDealerId ?? ''} aria-label={t('switchDealer')}
        onChange={async (e) => { setBusy(true); try { await switchDealer(e.target.value || null); } finally { setBusy(false); } }}
        className="h-10 max-w-[260px] appearance-none rounded-xl border border-line bg-surface pl-9 pr-8 text-sm font-semibold text-ink focus:border-brand focus:outline-none">
        <option value="">{t('allDealers')} ({me.dealers.length})</option>
        {me.dealers.map((d) => <option key={d.id} value={d.id}>{d.code} · {pick(d.name, d.nameEn)}</option>)}
      </select>
      <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 size-4 -translate-y-1/2 text-ink-3" />
    </label>
  );
}

function usePref(key: string, cls: string) {
  const [on, setOn] = useState(() => localStorage.getItem(key) === '1');
  useEffect(() => { document.documentElement.classList.toggle(cls, on); localStorage.setItem(key, on ? '1' : '0'); }, [on, key, cls]);
  return [on, setOn] as const;
}

function UserMenu() {
  const { me, logout } = useAuth();
  const { t, lang, setLang, L } = useI18n();
  const [dark, setDark] = useState(() => document.documentElement.classList.contains('dark'));
  const [large, setLarge] = usePref('fsc.large', 'text-large');
  const [still, setStill] = usePref('fsc.still', 'reduce-motion');
  const [pw, setPw] = useState(false);
  const nav = useNavigate();
  const setTheme = (d: boolean) => {
    setDark(d); document.documentElement.classList.toggle('dark', d); localStorage.setItem('fsc.theme', d ? 'dark' : 'light');
    void api.post('/auth/preferences', { theme: d ? 'dark' : 'light' }).catch(() => {});
  };
  const changeLang = (l: 'th' | 'en') => { setLang(l); void api.post('/auth/preferences', { language: l }).catch(() => {}); };
  if (!me) return null;
  const initials = me.user.fullName.split(/\s+/).map((s) => s[0]).slice(0, 2).join('').toUpperCase();
  return (
    <>
      <Popover width="w-72" button={(toggle) => (
        <button onClick={toggle} className="flex items-center gap-2 rounded-xl py-1 pl-1 pr-2 hover:bg-surface-2" aria-label="user menu">
          <span className="grid size-9 place-items-center rounded-full bg-ink text-xs font-bold text-page ring-2 ring-brand/70">{initials}</span>
          <span className="hidden text-left lg:block"><span className="block max-w-[140px] truncate text-sm font-semibold leading-tight text-ink">{me.user.fullName}</span><span className="block text-[11px] leading-tight text-ink-2">{L(ROLES, me.user.role)}</span></span>
          <ChevronDown className="hidden size-4 text-ink-3 lg:block" />
        </button>
      )}>
        {(close) => (
          <div className="space-y-3 p-1">
            <div className="rounded-lg bg-surface-2 p-3">
              <p className="text-sm font-semibold text-ink">{me.user.fullName}</p>
              <p className="text-xs text-ink-2">@{me.user.username} · {L(ROLES, me.user.role)}</p>
            </div>
            <div className="flex items-center justify-between px-1">
              <span className="text-sm text-ink-2">{t('language')}</span>
              <div className="inline-flex rounded-lg border border-line p-0.5">
                {(['th', 'en'] as const).map((l) => <button key={l} onClick={() => changeLang(l)} className={clsx('rounded-md px-2.5 py-1 text-xs font-bold', lang === l ? 'bg-brand text-brand-ink' : 'text-ink-2')}>{l === 'th' ? 'ไทย' : 'EN'}</button>)}
              </div>
            </div>
            <div className="flex items-center justify-between px-1">
              <span className="text-sm text-ink-2">{t('theme')}</span>
              <div className="inline-flex rounded-lg border border-line p-0.5">
                <button onClick={() => setTheme(false)} className={clsx('flex items-center gap-1 rounded-md px-2 py-1 text-xs font-bold', !dark ? 'bg-brand text-brand-ink' : 'text-ink-2')}><Sun className="size-3.5" />{t('light')}</button>
                <button onClick={() => setTheme(true)} className={clsx('flex items-center gap-1 rounded-md px-2 py-1 text-xs font-bold', dark ? 'bg-brand text-brand-ink' : 'text-ink-2')}><Moon className="size-3.5" />{t('dark')}</button>
              </div>
            </div>
            <div className="space-y-2 px-1">
              <Checkbox label={<span className="flex items-center gap-1.5"><Type className="size-4 text-ink-3" />{t('largeText')}</span>} checked={large} onChange={setLarge} />
              <Checkbox label={<span className="flex items-center gap-1.5"><Wind className="size-4 text-ink-3" />{t('reduceMotion')}</span>} checked={still} onChange={setStill} />
            </div>
            <div className="border-t border-line pt-2">
              <button onClick={() => { close(); setPw(true); }} className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-sm text-ink hover:bg-surface-2"><KeyRound className="size-4 text-ink-3" />{t('changePassword')}</button>
              <button onClick={async () => { close(); await logout(); nav('/login'); }} className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-sm text-crit hover:bg-crit/5"><LogOut className="size-4" />{t('signOut')}</button>
            </div>
          </div>
        )}
      </Popover>
      <Modal open={pw} onClose={() => setPw(false)} title={t('changePassword')} size="sm"><ChangePasswordForm onDone={() => setPw(false)} /></Modal>
    </>
  );
}

function OfflineBanner() {
  const { t } = useI18n();
  const [off, setOff] = useState(!navigator.onLine);
  useEffect(() => {
    const on = () => setOff(false), offH = () => setOff(true);
    window.addEventListener('online', on); window.addEventListener('offline', offH);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', offH); };
  }, []);
  if (!off) return null;
  return <div className="flex items-center justify-center gap-2 bg-warn px-3 py-1.5 text-sm font-semibold text-black"><WifiOff className="size-4" />{t('offline')}</div>;
}

export function Shell() {
  const { t, pick } = useI18n();
  const { activeDealer, me } = useAuth();
  const [mobile, setMobile] = useState(false);
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('fsc.rail') === '1');
  const loc = useLocation();
  useEffect(() => { setMobile(false); }, [loc.pathname]);
  useEffect(() => { localStorage.setItem('fsc.rail', collapsed ? '1' : '0'); }, [collapsed]);
  const demo = me?.dealers.some((d) => d.code.startsWith('DEMO') && (!me.activeDealerId || d.id === me.activeDealerId));
  const subtitle = activeDealer ? pick(activeDealer.name, activeDealer.nameEn) : me?.isRegional ? t('allDealers') : '';

  const brandBlock = (rail: boolean) => (
    <div className={clsx('flex items-center gap-3 pb-5 pt-5', rail ? 'justify-center px-2' : 'px-5')}>
      {rail ? <LogoMark className="size-10 text-white" /> : (
        <div className="min-w-0">
          <Logo />
          {subtitle && <p className="mt-2.5 truncate border-l-2 border-[var(--dealer,var(--brand))] pl-2 text-[11px] font-medium text-white/55">{subtitle}</p>}
        </div>
      )}
    </div>
  );

  return (
    <div className="flex h-full">
      <aside className={clsx('relative hidden shrink-0 flex-col bg-premium transition-[width] duration-300 lg:flex no-print', collapsed ? 'w-[76px]' : 'w-[252px]')}>
        <div aria-hidden className="kerb h-[3px] w-full opacity-90" />
        {brandBlock(collapsed)}
        <Sidebar collapsed={collapsed} />
        <button onClick={() => setCollapsed((c) => !c)} aria-label={collapsed ? 'expand menu' : 'collapse menu'}
          className={clsx('mx-3 mb-4 flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-medium text-white/40 hover:bg-white/5 hover:text-white/70', collapsed && 'justify-center')}>
          {collapsed ? <PanelLeftOpen className="size-4" /> : <><PanelLeftClose className="size-4" />{t('collapse')}</>}
        </button>
      </aside>
      {mobile && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 bg-[#060b1a]/60 backdrop-blur-sm animate-fade" onClick={() => setMobile(false)} />
          <aside className="relative flex h-full w-[280px] flex-col bg-premium animate-slide-in">
            <div aria-hidden className="kerb h-[3px] w-full opacity-90" />
            <button onClick={() => setMobile(false)} className="absolute right-3 top-5 rounded-lg p-1.5 text-white/70 hover:bg-white/10" aria-label="close"><X className="size-5" /></button>
            {brandBlock(false)}<Sidebar onNavigate={() => setMobile(false)} />
          </aside>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <OfflineBanner />
        <header className="sticky top-0 z-30 flex h-16 items-center gap-3 border-b border-line/60 bg-surface/70 px-3 backdrop-blur-xl sm:px-6 no-print">
          <button onClick={() => setMobile(true)} className="grid size-10 place-items-center rounded-xl text-ink-2 hover:bg-surface-2 lg:hidden" aria-label="menu"><Menu className="size-5" /></button>
          <GlobalSearch />
          <div className="ml-auto flex items-center gap-2">
            {demo && <span className="hidden sm:inline-flex"><Badge tone="warn">{t('demoBadge')}</Badge></span>}
            <DealerSwitcher />
            <Notifications />
            <UserMenu />
          </div>
        </header>
        <main className="scroll-thin flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-[1560px] px-3 py-6 sm:px-8 sm:py-8"><Outlet /></div>
        </main>
      </div>
    </div>
  );
}
