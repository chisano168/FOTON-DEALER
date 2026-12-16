import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api, setCsrf, ApiError } from './api';
import { useI18n } from './i18n';

export interface DealerInfo { id: string; code: string; name: string; nameEn: string | null; themeColor: string; logoPath: string | null; status: string; province: string | null }
export interface Me {
  user: { id: string; username: string; fullName: string; role: string; dealerId: string | null; language: 'th' | 'en'; theme: 'light' | 'dark'; mustChangePassword: boolean };
  permissions: string[];
  isRegional: boolean;
  dealers: DealerInfo[];
  activeDealerId: string | null;
  csrfToken: string;
}

interface AuthCtx {
  me: Me | null;
  loading: boolean;
  can: (perm: string) => boolean;
  refresh: () => Promise<Me | null>;
  logout: () => Promise<void>;
  switchDealer: (dealerId: string | null) => Promise<void>;
  activeDealer: DealerInfo | null;
}

const Ctx = createContext<AuthCtx | null>(null);

/** A dealer's theme colour is an accent (dot / stripe); the SENTINEL palette itself stays fixed. */
export function applyBrand(color: string | null | undefined) {
  const root = document.documentElement.style;
  if (color && /^#[0-9a-f]{6}$/i.test(color)) root.setProperty('--dealer', color);
  else root.removeProperty('--dealer');
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  const qc = useQueryClient();
  const { setLang } = useI18n();

  const refresh = useCallback(async () => {
    try {
      const m = await api.get<Me>('/auth/me');
      setCsrf(m.csrfToken);
      setMe(m);
      return m;
    } catch (e) {
      if (!(e instanceof ApiError) || e.status === 401) { setCsrf(null); setMe(null); }
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    const h = () => { setMe(null); setCsrf(null); qc.clear(); };
    window.addEventListener('fsc:unauthorized', h);
    return () => window.removeEventListener('fsc:unauthorized', h);
  }, [qc]);

  const activeDealer = me?.dealers.find((d) => d.id === me.activeDealerId) ?? null;
  useEffect(() => { applyBrand(activeDealer?.themeColor); }, [activeDealer?.themeColor]);
  useEffect(() => { if (me && !localStorage.getItem('fsc.lang')) setLang(me.user.language); }, [me, setLang]);

  const value: AuthCtx = {
    me, loading, activeDealer,
    can: (p) => !!me?.permissions.includes(p),
    refresh,
    logout: async () => {
      try { await api.post('/auth/logout'); } catch { /* session may already be gone */ }
      setCsrf(null); setMe(null); qc.clear();
    },
    switchDealer: async (dealerId) => {
      await api.post('/auth/switch-dealer', { dealerId });
      await refresh();
      await qc.invalidateQueries();
    },
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const c = useContext(Ctx);
  if (!c) throw new Error('AuthProvider missing');
  return c;
}
