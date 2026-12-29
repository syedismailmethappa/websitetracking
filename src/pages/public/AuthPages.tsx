import { useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { AlertCircle, CheckCircle2, Eye, EyeOff, Loader2, Lock, Radar, RefreshCw, ShieldCheck } from 'lucide-react';
import { BrandMark } from '../../components/common/BrandMark';
import { useAuth } from '../../contexts/AuthContext';
import { IS_API_CONFIGURED, apiRequest } from '../../lib/api';

function AuthLayout({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children: React.ReactNode;
}) {
  const { mode, checkingHealth, recheckBackend } = useAuth();

  return (
    <div className="min-h-screen grid grid-cols-1 lg:grid-cols-12 bg-[#F4F7F6] dark:bg-[#080D12] text-[#10241D] dark:text-[#F8FAFC]">
      {/* Left Graphite Observability Panel */}
      <aside className="hidden lg:flex lg:col-span-5 xl:col-span-6 flex-col justify-between bg-[#0B1218] border-r border-[#1D2B35] p-10 xl:p-14 text-[#F8FAFC]">
        <Link to="/" className="inline-flex items-center gap-2.5 text-base font-semibold tracking-tight w-fit">
          <BrandMark className="w-7 h-7" />
          <span>Website Pulse Check</span>
        </Link>

        <div className="space-y-8 max-w-lg">
          <div className="space-y-3">
            <h2 className="text-3xl font-semibold tracking-tight leading-tight text-[#F8FAFC]">
              Reliable observability starts with real checks.
            </h2>
            <p className="text-sm text-[#94A3B8] leading-relaxed">
              Monitor websites, REST APIs, TLS certificates, and DNS records from one calm Graphite & Emerald command center.
            </p>
          </div>

          <svg viewBox="0 0 420 84" fill="none" className="w-full h-20" aria-hidden="true">
            <rect x="1" y="1" width="418" height="82" rx="10" fill="#111A22" stroke="#1D2B35" />
            <path
              d="M20 46H96L114 26L134 64L154 38L168 46H252L270 20L292 68L312 40L326 46H400"
              stroke="#10B981"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <circle cx="270" cy="20" r="3.5" fill="#38BDF8" />
            <line x1="20" y1="68" x2="400" y2="68" stroke="#1D2B35" strokeDasharray="3 4" />
          </svg>

          <div className="grid grid-cols-1 gap-3.5 text-xs text-[#94A3B8]">
            <div className="flex items-start gap-2.5">
              <Radar className="w-4 h-4 text-[#10B981] shrink-0 mt-0.5" aria-hidden="true" />
              <span>Honest monitoring coverage — unobserved intervals are never assumed operational.</span>
            </div>
            <div className="flex items-start gap-2.5">
              <ShieldCheck className="w-4 h-4 text-[#10B981] shrink-0 mt-0.5" aria-hidden="true" />
              <span>Workspace isolation and role-based permissions enforced on every Django endpoint.</span>
            </div>
            <div className="flex items-start gap-2.5">
              <Lock className="w-4 h-4 text-[#38BDF8] shrink-0 mt-0.5" aria-hidden="true" />
              <span>Encrypted credentials remain pinned server-side and are never transmitted to AI.</span>
            </div>
          </div>
        </div>

        <p className="text-xs text-[#64748B]">© 2026 Website Pulse Check</p>
      </aside>

      {/* Right Clean Auth Form */}
      <main className="lg:col-span-7 xl:col-span-6 flex flex-col items-center justify-center px-5 py-12">
        <Link to="/" className="lg:hidden inline-flex items-center gap-2.5 text-base font-semibold mb-8">
          <BrandMark className="w-7 h-7" />
          <span>Website Pulse Check</span>
        </Link>

        <div className="w-full max-w-md rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] p-6 sm:p-8 shadow-sm">
          <h1 className="text-xl font-semibold tracking-tight text-[#10241D] dark:text-[#F8FAFC]">{title}</h1>
          <p className="mt-1.5 text-sm text-[#52645D] dark:text-[#94A3B8]">{subtitle}</p>

          {checkingHealth && IS_API_CONFIGURED && (
            <div className="mt-4 flex items-center gap-2 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-[#F4F7F6] dark:bg-[#0B1218] p-3 text-xs text-[#52645D] dark:text-[#94A3B8]">
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0 text-[#047857] dark:text-[#10B981]" aria-hidden="true" />
              <span>Connecting to Website Pulse Check API...</span>
            </div>
          )}

          {!checkingHealth && mode === 'preview' && (
            <div className="mt-4 rounded-lg border border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 p-3 text-xs text-amber-900 dark:text-amber-200 flex items-start justify-between gap-3">
              <span>
                Django API is currently unreachable. Real authentication is disabled; you can inspect the interface in read-only Preview Mode.
              </span>
              {IS_API_CONFIGURED && (
                <button
                  type="button"
                  onClick={() => void recheckBackend()}
                  className="inline-flex items-center gap-1 font-semibold underline shrink-0 cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" aria-hidden="true" />
                  Retry
                </button>
              )}
            </div>
          )}

          <div className="mt-6">{children}</div>
        </div>
      </main>
    </div>
  );
}

const INPUT_CLASS =
  'w-full rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-[#F4F7F6] dark:bg-[#0B1218] px-3.5 py-2.5 text-sm text-[#10241D] dark:text-[#F8FAFC] placeholder:text-[#64748B] focus:outline-none focus:ring-2 focus:ring-[#10B981]';

export function LoginPage() {
  const {
    login,
    mode,
    checkingHealth,
    isAuthenticated,
    enterPreviewMode,
    sessionExpired,
    clearSessionExpired,
  } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const requestedPath = (location.state as { from?: { pathname?: string; search?: string } } | null)?.from;
  const redirectTo =
    requestedPath?.pathname && requestedPath.pathname.startsWith('/app')
      ? `${requestedPath.pathname}${requestedPath.search || ''}`
      : '/app';

  if (!checkingHealth && mode === 'live' && isAuthenticated) {
    return <Navigate to={redirectTo} replace />;
  }

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    clearSessionExpired();
    if (!email.trim() || !password) {
      setError('Please enter your email address and password.');
      return;
    }
    setSubmitting(true);
    try {
      await login(email, password);
      navigate(redirectTo, { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign in failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthLayout title="Sign in" subtitle="Access your workspace monitors, incidents, and alerts.">
      <form onSubmit={onSubmit} className="space-y-4">
        {sessionExpired && mode === 'live' && !error && (
          <div
            role="status"
            className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 p-3 text-xs text-amber-900 dark:text-amber-200"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>Your session expired. Please sign in again to continue.</span>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-red-500/30 bg-red-50 dark:bg-red-500/10 p-3 text-xs text-red-700 dark:text-red-300"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <div>
          <label htmlFor="login-email" className="block text-xs font-medium text-[#52645D] dark:text-[#94A3B8] mb-1.5">
            Email address
          </label>
          <input
            id="login-email"
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className={INPUT_CLASS}
            placeholder="you@company.com"
          />
        </div>

        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label htmlFor="login-password" className="text-xs font-medium text-[#52645D] dark:text-[#94A3B8]">
              Password
            </label>
            <Link to="/forgot-password" className="text-xs text-[#047857] dark:text-[#10B981] hover:underline">
              Forgot password?
            </Link>
          </div>
          <div className="relative">
            <input
              id="login-password"
              type={showPassword ? 'text' : 'password'}
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className={`${INPUT_CLASS} pr-10`}
            />
            <button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-[#64748B] hover:text-[#10241D] dark:hover:text-[#F8FAFC] cursor-pointer"
            >
              {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
        </div>

        <button
          type="submit"
          disabled={submitting || checkingHealth || mode === 'preview'}
          className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-[#047857] dark:bg-[#10B981] dark:text-[#04140F] hover:bg-[#065F46] dark:hover:bg-[#059669] disabled:opacity-50 disabled:cursor-not-allowed text-white text-sm font-semibold transition-colors cursor-pointer"
        >
          {submitting && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
          {submitting ? 'Signing in...' : 'Sign in'}
        </button>

        {!checkingHealth && mode === 'preview' && (
          <button
            type="button"
            onClick={() => {
              enterPreviewMode();
              navigate('/app');
            }}
            className="w-full py-2.5 px-4 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] text-[#10241D] dark:text-[#F8FAFC] hover:bg-[#F4F7F6] dark:hover:bg-[#17232D] text-sm font-medium transition-colors cursor-pointer"
          >
            Continue in Preview Mode
          </button>
        )}
      </form>

      <p className="mt-6 text-center text-xs text-[#64748B]">
        No account yet?{' '}
        <Link to="/register" className="text-[#047857] dark:text-[#10B981] font-semibold hover:underline">
          Create an account
        </Link>
      </p>
    </AuthLayout>
  );
}

export function RegisterPage() {
  const { register, mode, checkingHealth, isAuthenticated, enterPreviewMode } = useAuth();
  const navigate = useNavigate();
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  if (!checkingHealth && mode === 'live' && isAuthenticated) {
    return <Navigate to="/app" replace />;
  }

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    if (password.length < 10) {
      setError('Password must be at least 10 characters long.');
      return;
    }
    setSubmitting(true);
    try {
      await register(fullName, email, password);
      navigate('/app');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registration failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthLayout title="Create account" subtitle="Set up your Website Pulse Check workspace.">
      <form onSubmit={onSubmit} className="space-y-4">
        {error && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-red-500/30 bg-red-50 dark:bg-red-500/10 p-3 text-xs text-red-700 dark:text-red-300"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <div>
          <label htmlFor="reg-name" className="block text-xs font-medium text-[#52645D] dark:text-[#94A3B8] mb-1.5">
            Full name
          </label>
          <input
            id="reg-name"
            type="text"
            required
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            className={INPUT_CLASS}
            placeholder="Alex Morgan"
          />
        </div>

        <div>
          <label htmlFor="reg-email" className="block text-xs font-medium text-[#52645D] dark:text-[#94A3B8] mb-1.5">
            Work email
          </label>
          <input
            id="reg-email"
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className={INPUT_CLASS}
            placeholder="you@company.com"
          />
        </div>

        <div>
          <label htmlFor="reg-password" className="block text-xs font-medium text-[#52645D] dark:text-[#94A3B8] mb-1.5">
            Password (min 10 characters)
          </label>
          <div className="relative">
            <input
              id="reg-password"
              type={showPassword ? 'text' : 'password'}
              required
              minLength={10}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className={`${INPUT_CLASS} pr-10`}
            />
            <button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-[#64748B] hover:text-[#10241D] dark:hover:text-[#F8FAFC] cursor-pointer"
            >
              {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
          {password.length > 0 && password.length < 10 && (
            <p className="mt-1 text-[11px] text-amber-600 dark:text-[#F59E0B]">
              {10 - password.length} more character{10 - password.length === 1 ? '' : 's'} required.
            </p>
          )}
        </div>

        <button
          type="submit"
          disabled={submitting || checkingHealth || mode === 'preview'}
          className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-[#047857] dark:bg-[#10B981] dark:text-[#04140F] hover:bg-[#065F46] dark:hover:bg-[#059669] disabled:opacity-50 disabled:cursor-not-allowed text-white text-sm font-semibold transition-colors cursor-pointer"
        >
          {submitting && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
          {submitting ? 'Creating workspace...' : 'Create workspace'}
        </button>

        {!checkingHealth && mode === 'preview' && (
          <button
            type="button"
            onClick={() => {
              enterPreviewMode();
              navigate('/app');
            }}
            className="w-full py-2.5 px-4 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] text-[#10241D] dark:text-[#F8FAFC] hover:bg-[#F4F7F6] dark:hover:bg-[#17232D] text-sm font-medium transition-colors cursor-pointer"
          >
            Explore Preview Mode
          </button>
        )}
      </form>

      <p className="mt-6 text-center text-xs text-[#64748B]">
        Already have an account?{' '}
        <Link to="/login" className="text-[#047857] dark:text-[#10B981] font-semibold hover:underline">
          Sign in
        </Link>
      </p>
    </AuthLayout>
  );
}

export function ForgotPasswordPage() {
  const { mode } = useAuth();
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    if (mode === 'preview') {
      setError('Password reset emails require a connected Django backend.');
      return;
    }
    setSubmitting(true);
    try {
      await apiRequest('/api/v1/auth/forgot-password/', {
        method: 'POST',
        body: JSON.stringify({ email }),
      });
      setSent(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send reset request.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthLayout title="Reset password" subtitle="Enter your email to receive a password reset link.">
      {sent ? (
        <div className="space-y-4">
          <div className="flex items-start gap-2 rounded-lg border border-[#10B981]/30 bg-[#10B981]/10 p-3 text-xs text-[#047857] dark:text-[#10B981]">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            <span>If an account matches that address, a reset link has been queued.</span>
          </div>
          <Link to="/login" className="block text-center text-sm font-semibold text-[#047857] dark:text-[#10B981] hover:underline">
            Return to sign in
          </Link>
        </div>
      ) : (
        <form onSubmit={onSubmit} className="space-y-4">
          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-red-500/30 bg-red-50 dark:bg-red-500/10 p-3 text-xs text-red-700 dark:text-red-300"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}
          <div>
            <label htmlFor="fp-email" className="block text-xs font-medium text-[#52645D] dark:text-[#94A3B8] mb-1.5">
              Account email
            </label>
            <input
              id="fp-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className={INPUT_CLASS}
              placeholder="you@company.com"
            />
          </div>
          <button
            type="submit"
            disabled={mode === 'preview' || submitting}
            className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-[#047857] dark:bg-[#10B981] dark:text-[#04140F] hover:bg-[#065F46] dark:hover:bg-[#059669] disabled:opacity-50 text-white text-sm font-semibold cursor-pointer"
          >
            {submitting && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
            Send reset link
          </button>
          <Link to="/login" className="block text-center text-xs text-[#64748B] hover:underline">
            Back to sign in
          </Link>
        </form>
      )}
    </AuthLayout>
  );
}
