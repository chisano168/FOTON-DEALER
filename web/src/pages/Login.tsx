import { useState, type FormEvent } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Building2, Eye, EyeOff, Globe2, KeyRound, Lock, ShieldCheck, User } from 'lucide-react';
import clsx from 'clsx';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useI18n } from '../lib/i18n';
import { Button, Field, Input, Notice, Select, errorText, useToast } from '../components/ui';

export function LoginPage() {
  const { t, lang, setLang, pick } = useI18n();
  const { me, refresh } = useAuth();
  const nav = useNavigate();
  const [mode, setMode] = useState<'dealer' | 'regional'>(() => (localStorage.getItem('fsc.loginMode') === 'regional' ? 'regional' : 'dealer'));
  const [dealerCode, setDealerCode] = useState(() => localStorage.getItem('fsc.dealerCode') ?? '');
  const [pin, setPin] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const opts = useQuery({ queryKey: ['login-options'], queryFn: () => api.get('/auth/login-options') });

  if (me) return <Navigate to={me.user.mustChangePassword ? '/change-password' : '/'} replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setErr(null); setBusy(true);
    try {
      await api.post('/auth/login', mode === 'dealer' ? { mode, dealerCode: dealerCode.trim(), pin, username: username.trim(), password } : { mode, username: username.trim(), password });
      localStorage.setItem('fsc.loginMode', mode);
      if (mode === 'dealer') localStorage.setItem('fsc.dealerCode', dealerCode.trim().toUpperCase());
      const m = await refresh();
      nav(m?.user.mustChangePassword ? '/change-password' : '/', { replace: true });
    } catch (e) {
      setErr(e instanceof ApiError && e.status === 429 ? (lang === 'th' ? 'พยายามเข้าสู่ระบบหลายครั้งเกินไป กรุณารอสักครู่' : 'Too many attempts. Please wait a moment.') : errorText(e, t));
      setPin(''); setPassword('');
    } finally { setBusy(false); }
  };

  return (
    <div className="relative grid min-h-full lg:grid-cols-[1.1fr_1fr]">
      <div className="relative hidden overflow-hidden bg-premium lg:block">
        <div className="absolute inset-0 opacity-[0.07]" style={{ backgroundImage: 'radial-gradient(circle at 1px 1px, #fff 1px, transparent 0)', backgroundSize: '22px 22px' }} />
        <div className="absolute -bottom-40 -left-40 size-[560px] rounded-full bg-brand/30 blur-3xl" /><div className="absolute -right-32 top-20 size-[380px] rounded-full bg-brand-2/15 blur-3xl" />
        <div className="relative flex h-full flex-col justify-between p-12 text-white">
          <div className="flex items-center gap-3"><div className="grid size-11 place-items-center rounded-xl bg-brand-grad shadow-glow hairline-top"><span className="text-xl font-black tracking-tighter">F</span></div><span className="text-lg font-bold">FOTON <span className="font-medium text-white/55">Service Command</span></span></div>
          <div className="max-w-lg animate-fade-up">
            <h1 className="text-[44px] font-bold leading-[1.15] tracking-tight">{lang === 'th' ? <>ทุกคันในศูนย์<br /><span className="text-brand-grad">อยู่ในสายตา</span></> : <>Every vehicle.<br /><span className="text-brand-grad">In view.</span></>}</h1>
            <div className="mt-10 flex flex-wrap gap-2.5">
              {(lang === 'th' ? ['อายุงานไม่รีเซ็ต', 'ติดตาม FOTON RO', 'รายงานคลิกเดียว'] : ['Aging never resets', 'FOTON RO tracking', 'One-click reports']).map((x) => (
                <span key={x} className="rounded-full border border-white/12 bg-white/[0.06] px-3.5 py-1.5 text-sm font-medium text-white/80 backdrop-blur">{x}</span>
              ))}
            </div>
          </div>
          <p className="text-xs text-white/40">Asia/Bangkok · {new Date().getFullYear()}</p>
        </div>
      </div>

      <div className="flex items-center justify-center px-4 py-10 sm:px-8">
        <div className="w-full max-w-[420px] animate-fade-up">
          <div className="mb-6 flex items-center justify-between">
            <div className="flex items-center gap-2 lg:hidden"><div className="grid size-9 place-items-center rounded-xl bg-brand-grad text-white shadow-glow"><span className="font-black">F</span></div><span className="font-bold text-ink">FOTON Service Command</span></div>
            <button onClick={() => setLang(lang === 'th' ? 'en' : 'th')} className="ml-auto flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-semibold text-ink-2 hover:bg-surface-2"><Globe2 className="size-4" />{lang === 'th' ? 'English' : 'ภาษาไทย'}</button>
          </div>
          <h2 className="text-[28px] font-bold tracking-tight text-ink">{t('signIn')}</h2>

          <div className="mt-6 grid grid-cols-2 gap-1 rounded-2xl border border-line/70 bg-surface-2 p-1" role="tablist">
            {(['dealer', 'regional'] as const).map((m) => (
              <button key={m} role="tab" aria-selected={mode === m} onClick={() => { setMode(m); setErr(null); }}
                className={clsx('flex items-center justify-center gap-2 rounded-xl py-2.5 text-sm font-semibold transition', mode === m ? 'bg-midnight text-white shadow-lift dark:bg-brand' : 'text-ink-2 hover:text-ink')}>
                {m === 'dealer' ? <Building2 className="size-4" /> : <ShieldCheck className="size-4" />}
                {m === 'dealer' ? (lang === 'th' ? 'ศูนย์บริการ' : 'Dealer') : (lang === 'th' ? 'ภูมิภาค / ผู้ดูแล' : 'Regional / Admin')}
              </button>
            ))}
          </div>

          <form onSubmit={submit} className="mt-6 space-y-4" autoComplete="on">
            {mode === 'dealer' && (
              <>
                <Field label={t('dealerCode')} required>
                  {opts.data?.showDealerList && opts.data.dealers?.length ? (
                    <Select value={dealerCode} onChange={(e) => setDealerCode(e.target.value)} required>
                      <option value="">—</option>
                      {opts.data.dealers.map((d: { code: string; name: string; nameEn: string | null }) => <option key={d.code} value={d.code}>{d.code} · {pick(d.name, d.nameEn)}</option>)}
                    </Select>
                  ) : (
                    <div className="relative"><Building2 className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-3" />
                      <Input className="h-12 pl-9 text-base uppercase" value={dealerCode} onChange={(e) => setDealerCode(e.target.value)} autoComplete="organization" required maxLength={20} /></div>
                  )}
                </Field>
                <Field label={t('dealerPin')} required>
                  <div className="relative"><KeyRound className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-3" />
                    <Input className="h-12 pl-9 text-lg tracking-[0.4em] tabular" type="password" inputMode="numeric" pattern="\d{6}" maxLength={6} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} autoComplete="off" required /></div>
                </Field>
              </>
            )}
            <Field label={t('username')} required>
              <div className="relative"><User className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-3" />
                <Input className="h-12 pl-9 text-base" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" autoCapitalize="none" required /></div>
            </Field>
            <Field label={t('password')} required>
              <div className="relative"><Lock className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-3" />
                <Input className="h-12 pl-9 pr-11 text-base" type={show ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
                <button type="button" onClick={() => setShow((s) => !s)} className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-ink-3 hover:text-ink" aria-label="show password">{show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}</button></div>
            </Field>
            {err && <Notice tone="crit">{err}</Notice>}
            <Button type="submit" size="lg" className="w-full" loading={busy}>{t('signIn')}</Button>
          </form>
          <p className="mt-6 text-center text-xs text-ink-3">{lang === 'th' ? 'หากลืมรหัสผ่านหรือ PIN กรุณาติดต่อผู้ดูแลระบบ' : 'Forgot your password or PIN? Contact your administrator.'}</p>
        </div>
      </div>
    </div>
  );
}

export function ChangePasswordForm({ onDone, forced }: { onDone?: () => void; forced?: boolean }) {
  const { t } = useI18n();
  const toast = useToast();
  const { refresh } = useAuth();
  const [cur, setCur] = useState('');
  const [n1, setN1] = useState('');
  const [n2, setN2] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (n1 !== n2) { setErr(t('passwordMismatch')); return; }
    setBusy(true); setErr(null);
    try {
      await api.post('/auth/change-password', { currentPassword: cur, newPassword: n1 });
      toast.ok();
      await refresh();
      onDone?.();
    } catch (e) { setErr(errorText(e, t)); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={submit} className="space-y-4">
      {forced && <Notice tone="warn">{t('mustChangePassword')}</Notice>}
      <Field label={t('currentPassword')} required><Input type="password" value={cur} onChange={(e) => setCur(e.target.value)} autoComplete="current-password" required /></Field>
      <Field label={t('newPassword')} hint={t('passwordRule')} required><Input type="password" value={n1} onChange={(e) => setN1(e.target.value)} autoComplete="new-password" minLength={10} required /></Field>
      <Field label={t('confirmPassword')} required><Input type="password" value={n2} onChange={(e) => setN2(e.target.value)} autoComplete="new-password" required /></Field>
      {err && <Notice tone="crit">{err}</Notice>}
      <Button type="submit" className="w-full" loading={busy}>{t('save')}</Button>
    </form>
  );
}

export function ForcedChangePassword() {
  const { me } = useAuth();
  const nav = useNavigate();
  const { t } = useI18n();
  if (!me) return <Navigate to="/login" replace />;
  return (
    <div className="flex min-h-full items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl border border-line bg-surface p-6 shadow-xl animate-fade-up">
        <h1 className="mb-4 text-xl font-bold text-ink">{t('changePassword')}</h1>
        <ChangePasswordForm forced onDone={() => nav('/', { replace: true })} />
      </div>
    </div>
  );
}
