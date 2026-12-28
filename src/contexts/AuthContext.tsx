import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { apiRequest, checkBackendHealth } from '../lib/api';
import { DEMO_USER, DEMO_WORKSPACES } from '../lib/demoData';
import type { BackendHealth, User, Workspace } from '../types';

interface AuthContextValue {
  mode: 'live' | 'preview';
  checkingHealth: boolean;
  health: BackendHealth;
  user: User | null;
  workspaces: Workspace[];
  activeWorkspace: Workspace | null;
  isAuthenticated: boolean;
  switchWorkspace: (workspaceId: string) => void;
  enterPreviewMode: () => void;
  login: (email: string, password: string) => Promise<void>;
  register: (fullName: string, email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  recheckBackend: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [checkingHealth, setCheckingHealth] = useState(true);
  const [health, setHealth] = useState<BackendHealth>({ status: 'unavailable' });
  const [mode, setMode] = useState<'live' | 'preview'>('preview');
  const [user, setUser] = useState<User | null>(null);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string>('');

  const bootstrap = useCallback(async () => {
    setCheckingHealth(true);
    const status = await checkBackendHealth();
    setHealth(status);

    if (status.status === 'ok' || status.status === 'degraded') {
      setMode('live');
      try {
        const me = await apiRequest<{ user: User; workspaces: Workspace[] }>('/api/v1/auth/me/', {}, false);
        setUser(me.user);
        setWorkspaces(me.workspaces);
        if (me.workspaces.length > 0) {
          setActiveWorkspaceId((prev) => prev || me.workspaces[0].id);
        }
      } catch {
        setUser(null);
        setWorkspaces([]);
      }
    } else {
      setMode('preview');
      // Provide honest Preview Mode read-only session
      setUser(DEMO_USER);
      setWorkspaces(DEMO_WORKSPACES);
      setActiveWorkspaceId(DEMO_WORKSPACES[0].id);
    }
    setCheckingHealth(false);
  }, []);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  const enterPreviewMode = () => {
    setMode('preview');
    setUser(DEMO_USER);
    setWorkspaces(DEMO_WORKSPACES);
    setActiveWorkspaceId(DEMO_WORKSPACES[0].id);
  };

  const switchWorkspace = (workspaceId: string) => {
    setActiveWorkspaceId(workspaceId);
  };

  const login = async (email: string, password: string) => {
    if (mode === 'preview') {
      enterPreviewMode();
      return;
    }
    const res = await apiRequest<{ user: User; workspaces: Workspace[] }>('/api/v1/auth/login/', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    setUser(res.user);
    setWorkspaces(res.workspaces);
    if (res.workspaces.length > 0) {
      setActiveWorkspaceId(res.workspaces[0].id);
    }
  };

  const register = async (fullName: string, email: string, password: string) => {
    if (mode === 'preview') {
      enterPreviewMode();
      return;
    }
    const res = await apiRequest<{ user: User; workspaces: Workspace[] }>('/api/v1/auth/register/', {
      method: 'POST',
      body: JSON.stringify({ full_name: fullName, email, password }),
    });
    setUser(res.user);
    setWorkspaces(res.workspaces);
    if (res.workspaces.length > 0) {
      setActiveWorkspaceId(res.workspaces[0].id);
    }
  };

  const logout = async () => {
    if (mode === 'live') {
      try {
        await apiRequest('/api/v1/auth/logout/', { method: 'POST' }, false);
      } catch {
        // Ignore logout network error
      }
    }
    setUser(null);
    setWorkspaces([]);
    setActiveWorkspaceId('');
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
