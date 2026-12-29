import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  IS_API_CONFIGURED,
  apiRequest,
  checkBackendHealth,
  clearFallbackAuthTokens,
  setAuthFailureHandler,
  setFallbackAuthTokens,
} from '../lib/api';
import { DEMO_USER, DEMO_WORKSPACES } from '../lib/demoData';
import type { BackendHealth, User, Workspace } from '../types';

const WORKSPACE_STORAGE_KEY = 'pulsewatch-active-workspace-id';
const LEGACY_TOKEN_KEYS = [
  'access',
  'refresh',
  'access_token',
  'refresh_token',
  'jwt',
  'token',
  'pulsewatch-token',
  'pulsewatch-access',
  'pulsewatch-refresh',
];

function purgeLegacyTokenStorage(): void {
  try {
    for (const key of LEGACY_TOKEN_KEYS) {
      localStorage.removeItem(key);
      sessionStorage.removeItem(key);
    }
  } catch {
    // Ignore storage access errors
  }
}

function readStoredWorkspaceId(): string {
  try {
    return localStorage.getItem(WORKSPACE_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

function persistWorkspaceId(workspaceId: string): void {
  try {
    if (workspaceId) {
      localStorage.setItem(WORKSPACE_STORAGE_KEY, workspaceId);
    } else {
      localStorage.removeItem(WORKSPACE_STORAGE_KEY);
    }
  } catch {
    // Ignore storage access errors
  }
}

function resolveValidWorkspaceId(available: Workspace[], preferredId?: string): string {
  if (available.length === 0) return '';
  if (preferredId && available.some((w) => w.id === preferredId)) {
    return preferredId;
  }
  return available[0].id;
}

interface AuthContextValue {
  mode: 'live' | 'preview';
  checkingHealth: boolean;
  health: BackendHealth;
  user: User | null;
  workspaces: Workspace[];
  activeWorkspace: Workspace | null;
  isAuthenticated: boolean;
  sessionExpired: boolean;
  clearSessionExpired: () => void;
  switchWorkspace: (workspaceId: string) => void;
  enterPreviewMode: () => void;
  login: (email: string, password: string) => Promise<void>;
  register: (fullName: string, email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  recheckBackend: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const [checkingHealth, setCheckingHealth] = useState(IS_API_CONFIGURED);
  const [health, setHealth] = useState<BackendHealth>({ status: 'unavailable' });
  const [mode, setMode] = useState<'live' | 'preview'>('preview');
  const [user, setUser] = useState<User | null>(IS_API_CONFIGURED ? null : DEMO_USER);
  const [workspaces, setWorkspaces] = useState<Workspace[]>(
    IS_API_CONFIGURED ? [] : DEMO_WORKSPACES
  );
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string>(
    IS_API_CONFIGURED ? '' : DEMO_WORKSPACES[0].id
  );
  const [sessionExpired, setSessionExpired] = useState(false);
  const hadSessionRef = useRef(false);
  const bootstrapInFlightRef = useRef<Promise<void> | null>(null);

  const clearSessionState = useCallback(
    (markExpired = false) => {
      purgeLegacyTokenStorage();
      clearFallbackAuthTokens();
      persistWorkspaceId('');
      hadSessionRef.current = false;
      setUser(null);
      setWorkspaces([]);
      setActiveWorkspaceId('');
      setSessionExpired(markExpired);
      queryClient.clear();
    },
    [queryClient]
  );

  // Register global auth failure handler so failed refresh clears invalid state once
  useEffect(() => {
    setAuthFailureHandler(() => {
      clearSessionState(hadSessionRef.current);
    });
    return () => setAuthFailureHandler(null);
  }, [clearSessionState]);

  const applyAuthenticatedSession = useCallback(
    (nextUser: User, nextWorkspaces: Workspace[]) => {
      purgeLegacyTokenStorage();
      const storedWsId = readStoredWorkspaceId();
      const validWsId = resolveValidWorkspaceId(nextWorkspaces, storedWsId);
      hadSessionRef.current = true;
      setUser(nextUser);
      setWorkspaces(nextWorkspaces);
      setActiveWorkspaceId(validWsId);
      persistWorkspaceId(validWsId);
      setSessionExpired(false);
    },
    []
  );

  const bootstrap = useCallback(async () => {
    purgeLegacyTokenStorage();
    if (!IS_API_CONFIGURED) {
      setMode('preview');
      setUser(DEMO_USER);
      setWorkspaces(DEMO_WORKSPACES);
      setActiveWorkspaceId(DEMO_WORKSPACES[0].id);
      setSessionExpired(false);
      setCheckingHealth(false);
      return;
    }

    if (bootstrapInFlightRef.current) {
      return bootstrapInFlightRef.current;
    }

    const run = (async () => {
      setCheckingHealth(true);
      const status = await checkBackendHealth();
      setHealth(status);

      if (status.status === 'ok' || status.status === 'degraded') {
        setMode('live');
        try {
          // retryOnAuth=true allows a single refresh rotation if access cookie expired while refresh cookie is valid
          const me = await apiRequest<{ user: User; workspaces: Workspace[] }>('/api/v1/auth/me/', {}, true);
          applyAuthenticatedSession(me.user, me.workspaces);
        } catch {
          clearSessionState(false);
        }
      } else {
        setMode('preview');
        setUser(DEMO_USER);
        setWorkspaces(DEMO_WORKSPACES);
        setActiveWorkspaceId(DEMO_WORKSPACES[0].id);
        setSessionExpired(false);
      }
      setCheckingHealth(false);
    })().finally(() => {
      bootstrapInFlightRef.current = null;
    });

    bootstrapInFlightRef.current = run;
    return run;
  }, [applyAuthenticatedSession, clearSessionState]);

  useEffect(() => {
    if (!IS_API_CONFIGURED) return;
    void bootstrap();
  }, [bootstrap]);

  const enterPreviewMode = () => {
    setMode('preview');
    setUser(DEMO_USER);
    setWorkspaces(DEMO_WORKSPACES);
    setActiveWorkspaceId(DEMO_WORKSPACES[0].id);
    setSessionExpired(false);
  };

  const switchWorkspace = (workspaceId: string) => {
    if (!workspaces.some((w) => w.id === workspaceId)) return;
    setActiveWorkspaceId(workspaceId);
    if (mode === 'live') {
      persistWorkspaceId(workspaceId);
    }
  };

  const login = async (email: string, password: string) => {
    if (mode === 'preview') {
      enterPreviewMode();
      return;
    }
    purgeLegacyTokenStorage();
    clearFallbackAuthTokens();
    queryClient.clear();
    const res = await apiRequest<{
      user: User;
      workspaces: Workspace[];
      access?: string;
      refresh?: string;
    }>(
      '/api/v1/auth/login/',
      {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      },
      false
    );
    setFallbackAuthTokens(res.access, res.refresh);
    applyAuthenticatedSession(res.user, res.workspaces);
  };

  const register = async (fullName: string, email: string, password: string) => {
    if (mode === 'preview') {
      enterPreviewMode();
      return;
    }
    purgeLegacyTokenStorage();
    clearFallbackAuthTokens();
    queryClient.clear();
    const res = await apiRequest<{
      user: User;
      workspaces: Workspace[];
      access?: string;
      refresh?: string;
    }>(
      '/api/v1/auth/register/',
      {
        method: 'POST',
        body: JSON.stringify({ full_name: fullName, email, password }),
      },
      false
    );
    setFallbackAuthTokens(res.access, res.refresh);
    applyAuthenticatedSession(res.user, res.workspaces);
  };

  const logout = async () => {
    if (mode === 'live') {
      try {
        await apiRequest('/api/v1/auth/logout/', { method: 'POST' }, false);
      } catch {
        // Always clear local session even if backend call fails
      }
    }
    clearSessionState(false);
  };

  const activeWorkspace = workspaces.find((w) => w.id === activeWorkspaceId) || workspaces[0] || null;

  return (
    <AuthContext.Provider
      value={{
        mode,
        checkingHealth,
        health,
        user,
        workspaces,
        activeWorkspace,
        isAuthenticated: Boolean(user),
        sessionExpired,
        clearSessionExpired: () => setSessionExpired(false),
        switchWorkspace,
        enterPreviewMode,
        login,
        register,
        logout,
        recheckBackend: bootstrap,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
