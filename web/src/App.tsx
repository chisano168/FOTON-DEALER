import { lazy, Suspense, type ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ApiError } from './lib/api';
import { I18nProvider } from './lib/i18n';
import { AuthProvider, useAuth } from './lib/auth';
import { Loading, ToastProvider, Empty } from './components/ui';
import { Shell } from './components/Shell';
import { LoginPage, ForcedChangePassword } from './pages/Login';

const CommandCenter = lazy(() => import('./pages/CommandCenter'));
const Briefing = lazy(() => import('./pages/Briefing'));
const Alerts = lazy(() => import('./pages/Alerts'));
const Actions = lazy(() => import('./pages/Actions'));
const Reports = lazy(() => import('./pages/Reports'));
const Jobs = lazy(() => import('./pages/Jobs'));
const JobNew = lazy(() => import('./pages/JobNew'));
const JobDetail = lazy(() => import('./pages/JobDetail'));
const Board = lazy(() => import('./pages/Board'));
const Aging = lazy(() => import('./pages/Aging'));
const Delays = lazy(() => import('./pages/Delays'));
const Parts = lazy(() => import('./pages/Parts'));
const Warranty = lazy(() => import('./pages/Warranty'));
const Technicians = lazy(() => import('./pages/Technicians'));
const FollowUps = lazy(() => import('./pages/FollowUps'));
const Repeats = lazy(() => import('./pages/Repeats'));
const Customers = lazy(() => import('./pages/Customers'));
const Vehicles = lazy(() => import('./pages/Vehicles'));
const Fleet = lazy(() => import('./pages/Fleet'));
const Models = lazy(() => import('./pages/Models'));
const ModelReview = lazy(() => import('./pages/ModelReview'));
const Catalog = lazy(() => import('./pages/Catalog'));
const Admin = lazy(() => import('./pages/admin/Admin'));

const qc = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: true,
      retry: (n, e) => !(e instanceof ApiError && [401, 403, 404].includes(e.status)) && n < 2,
    },
  },
});

function Protected({ children }: { children: ReactNode }) {
  const { me, loading } = useAuth();
  const loc = useLocation();
  if (loading) return <Loading />;
  if (!me) return <Navigate to="/login" replace state={{ from: loc.pathname }} />;
  if (me.user.mustChangePassword) return <Navigate to="/change-password" replace />;
  return <>{children}</>;
}

export function App() {
  return (
    <QueryClientProvider client={qc}>
      <I18nProvider>
        <ToastProvider>
          <AuthProvider>
            <BrowserRouter>
              <Suspense fallback={<Loading />}>
                <Routes>
                  <Route path="/login" element={<LoginPage />} />
                  <Route path="/change-password" element={<ForcedChangePassword />} />
                  <Route element={<Protected><Shell /></Protected>}>
                    <Route index element={<CommandCenter />} />
                    <Route path="briefing" element={<Briefing />} />
                    <Route path="alerts" element={<Alerts />} />
                    <Route path="actions" element={<Actions />} />
                    <Route path="reports" element={<Reports />} />
                    <Route path="jobs" element={<Jobs />} />
                    <Route path="jobs/new" element={<JobNew />} />
                    <Route path="jobs/:id" element={<JobDetail />} />
                    <Route path="board" element={<Board />} />
                    <Route path="aging" element={<Aging />} />
                    <Route path="delays" element={<Delays />} />
                    <Route path="parts" element={<Parts />} />
                    <Route path="warranty" element={<Warranty />} />
                    <Route path="technicians" element={<Technicians />} />
                    <Route path="followups" element={<FollowUps />} />
                    <Route path="repeats" element={<Repeats />} />
                    <Route path="customers" element={<Customers />} />
                    <Route path="vehicles" element={<Vehicles />} />
                    <Route path="vehicles/:id" element={<Vehicles />} />
                    <Route path="fleet" element={<Fleet />} />
                    <Route path="models" element={<Models />} />
                    <Route path="model-review" element={<ModelReview />} />
                    <Route path="catalog" element={<Catalog />} />
                    <Route path="admin/*" element={<Admin />} />
                    <Route path="*" element={<Empty title="404" />} />
                  </Route>
                </Routes>
              </Suspense>
            </BrowserRouter>
          </AuthProvider>
        </ToastProvider>
      </I18nProvider>
    </QueryClientProvider>
  );
}
