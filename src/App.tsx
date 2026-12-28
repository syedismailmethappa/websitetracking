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
import { MonitorsHubPage } from './pages/app/MonitorsHubPage';
import { IncidentsHubPage } from './pages/app/IncidentsHubPage';
import { StatusPagesAdminPage } from './pages/app/StatusPagesAdminPage';
import { ReportsHubPage } from './pages/app/ReportsHubPage';
import { NotificationsPage } from './pages/app/NotificationsPage';
import { SettingsHubPage } from './pages/app/SettingsHubPage';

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
          </BrowserRouter>
        </AuthProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}
