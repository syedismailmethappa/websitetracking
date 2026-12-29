import { Suspense, lazy } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { ThemeProvider } from './contexts/ThemeContext';
import { AuthProvider } from './contexts/AuthContext';

const AppShell = lazy(() =>
  import('./components/layout/AppShell').then((m) => ({ default: m.AppShell }))
);
const LandingPage = lazy(() =>
  import('./pages/public/LandingPage').then((m) => ({ default: m.LandingPage }))
);
const PricingPage = lazy(() =>
  import('./pages/public/PricingPage').then((m) => ({ default: m.PricingPage }))
);
const LoginPage = lazy(() =>
  import('./pages/public/AuthPages').then((m) => ({ default: m.LoginPage }))
);
const RegisterPage = lazy(() =>
  import('./pages/public/AuthPages').then((m) => ({ default: m.RegisterPage }))
);
const ForgotPasswordPage = lazy(() =>
  import('./pages/public/AuthPages').then((m) => ({ default: m.ForgotPasswordPage }))
);
const PublicStatusPage = lazy(() =>
  import('./pages/public/PublicStatusPage').then((m) => ({ default: m.PublicStatusPage }))
);
const DashboardPage = lazy(() =>
  import('./pages/app/DashboardPage').then((m) => ({ default: m.DashboardPage }))
);
const MonitorsHubPage = lazy(() =>
  import('./pages/app/MonitorsHubPage').then((m) => ({ default: m.MonitorsHubPage }))
);
const IncidentsHubPage = lazy(() =>
  import('./pages/app/IncidentsHubPage').then((m) => ({ default: m.IncidentsHubPage }))
);
const StatusPagesAdminPage = lazy(() =>
  import('./pages/app/StatusPagesAdminPage').then((m) => ({ default: m.StatusPagesAdminPage }))
);
const ReportsHubPage = lazy(() =>
  import('./pages/app/ReportsHubPage').then((m) => ({ default: m.ReportsHubPage }))
);
const NotificationsPage = lazy(() =>
  import('./pages/app/NotificationsPage').then((m) => ({ default: m.NotificationsPage }))
);
const SettingsHubPage = lazy(() =>
  import('./pages/app/SettingsHubPage').then((m) => ({ default: m.SettingsHubPage }))
);

function RouteFallback() {
  return (
    <div
      className="min-h-screen flex items-center justify-center bg-[#F4F7F6] dark:bg-[#080D12]"
      role="status"
      aria-label="Loading page"
    >
      <div className="w-5 h-5 rounded-full border-2 border-[#10B981]/30 border-t-[#10B981] animate-spin" />
    </div>
  );
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      gcTime: 5 * 60_000,
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <AuthProvider>
          <BrowserRouter>
            <Suspense fallback={<RouteFallback />}>
              <Routes>
                {/* Public Routes */}
                <Route path="/" element={<LandingPage />} />
                <Route path="/pricing" element={<PricingPage />} />
                <Route path="/login" element={<LoginPage />} />
                <Route path="/register" element={<RegisterPage />} />
                <Route path="/forgot-password" element={<ForgotPasswordPage />} />
                <Route path="/status/:slug" element={<PublicStatusPage />} />

                {/* Authenticated Console Routes (7 sections + compatible sub-route tab defaults) */}
                <Route path="/app" element={<AppShell />}>
                  <Route index element={<DashboardPage />} />

                  {/* Monitors Hub */}
                  <Route path="monitors" element={<MonitorsHubPage defaultTab="website" />} />
                  <Route path="api-monitors" element={<MonitorsHubPage defaultTab="api" />} />
                  <Route path="ssl" element={<MonitorsHubPage defaultTab="ssl" />} />
                  <Route path="dns" element={<MonitorsHubPage defaultTab="dns" />} />

                  {/* Incidents & AI Hub */}
                  <Route path="incidents" element={<IncidentsHubPage defaultTab="incidents" />} />
                  <Route path="ai" element={<IncidentsHubPage defaultTab="ai" />} />

                  {/* Status Pages */}
                  <Route path="status-pages" element={<StatusPagesAdminPage />} />

                  {/* Reports & Analytics Hub */}
                  <Route path="reports" element={<ReportsHubPage defaultTab="reports" />} />
                  <Route path="analytics" element={<ReportsHubPage defaultTab="analytics" />} />

                  {/* Notifications */}
                  <Route path="notifications" element={<NotificationsPage />} />

                  {/* Settings Hub */}
                  <Route path="settings" element={<SettingsHubPage defaultTab="general" />} />
                  <Route path="integrations" element={<SettingsHubPage defaultTab="integrations" />} />
                  <Route path="team" element={<SettingsHubPage defaultTab="team" />} />
                </Route>

                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </Suspense>
          </BrowserRouter>
        </AuthProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}
