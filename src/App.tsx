import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { ThemeProvider } from './contexts/ThemeContext';
import { AuthProvider } from './contexts/AuthContext';
import { AppShell } from './components/layout/AppShell';
import { LandingPage } from './pages/public/LandingPage';
import { PricingPage } from './pages/public/PricingPage';
import { ForgotPasswordPage, LoginPage, RegisterPage } from './pages/public/AuthPages';
import { PublicStatusPage } from './pages/public/PublicStatusPage';
import { DashboardPage } from './pages/app/DashboardPage';
import { MonitorsPage } from './pages/app/MonitorsPage';
import { SslMonitoringPage } from './pages/app/SslMonitoringPage';
import { DnsMonitoringPage } from './pages/app/DnsMonitoringPage';
import { IncidentsPage } from './pages/app/IncidentsPage';
import { AiTroubleshooterPage } from './pages/app/AiTroubleshooterPage';
import { StatusPagesAdminPage } from './pages/app/StatusPagesAdminPage';
import { AnalyticsPage } from './pages/app/AnalyticsPage';
import { ReportsPage } from './pages/app/ReportsPage';
import { NotificationsPage } from './pages/app/NotificationsPage';
import { IntegrationsPage } from './pages/app/IntegrationsPage';
import { TeamPage } from './pages/app/TeamPage';
import { SettingsPage } from './pages/app/SettingsPage';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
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
            <Routes>
              {/* Public Routes */}
              <Route path="/" element={<LandingPage />} />
              <Route path="/pricing" element={<PricingPage />} />
              <Route path="/login" element={<LoginPage />} />
              <Route path="/register" element={<RegisterPage />} />
              <Route path="/forgot-password" element={<ForgotPasswordPage />} />
              <Route path="/status/:slug" element={<PublicStatusPage />} />

              {/* Authenticated Console Routes */}
              <Route path="/app" element={<AppShell />}>
                <Route index element={<DashboardPage />} />
                <Route path="monitors" element={<MonitorsPage defaultType="website" />} />
                <Route path="api-monitors" element={<MonitorsPage defaultType="api" />} />
                <Route path="ssl" element={<SslMonitoringPage />} />
                <Route path="dns" element={<DnsMonitoringPage />} />
                <Route path="incidents" element={<IncidentsPage />} />
                <Route path="ai" element={<AiTroubleshooterPage />} />
                <Route path="status-pages" element={<StatusPagesAdminPage />} />
                <Route path="analytics" element={<AnalyticsPage />} />
                <Route path="reports" element={<ReportsPage />} />
                <Route path="notifications" element={<NotificationsPage />} />
                <Route path="integrations" element={<IntegrationsPage />} />
                <Route path="team" element={<TeamPage />} />
                <Route path="settings" element={<SettingsPage />} />
              </Route>

              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </BrowserRouter>
        </AuthProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}
