import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import * as authApi from './api.js';

/**
 * Session state for the whole app.
 *
 * `status` is a three-state machine rather than a boolean on purpose: "not known
 * yet" and "known to be signed out" need different rendering. Collapsing them
 * shows the login screen for a frame on every hard refresh, which reads as a
 * logout and throws away the user's place.
 */
const AuthContext = createContext(null);

export const AuthStatus = {
  LOADING: 'loading',
  AUTHENTICATED: 'authenticated',
  ANONYMOUS: 'anonymous',
};

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [status, setStatus] = useState(AuthStatus.LOADING);

  // Rehydrate on mount: an access token in localStorage is a hint, not proof, so
  // it is confirmed against /auth/me before the app renders anything private.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const restored = await authApi.restoreSession();
      if (cancelled) return;
      setUser(restored);
      setStatus(restored ? AuthStatus.AUTHENTICATED : AuthStatus.ANONYMOUS);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // The API client clears the token whenever a refresh fails. Listen so a session
  // that dies mid-use drops the user to the login screen instead of leaving them
  // clicking buttons that all 401.
  useEffect(() => {
    return authApi.onAuthChange((nextUser) => {
      if (!nextUser) {
        setUser(null);
        setStatus(AuthStatus.ANONYMOUS);
      }
    });
  }, []);

  const signIn = useCallback(async (email, password) => {
    const signedIn = await authApi.login(email, password);
    setUser(signedIn);
    setStatus(AuthStatus.AUTHENTICATED);
    return signedIn;
  }, []);

  const signUp = useCallback(async (details) => {
    const created = await authApi.register(details);
    return created;
  }, []);

  const signOut = useCallback(async () => {
    await authApi.logout();
    setUser(null);
    setStatus(AuthStatus.ANONYMOUS);
  }, []);

  const value = useMemo(
    () => ({
      user,
      status,
      isAuthenticated: status === AuthStatus.AUTHENTICATED,
      isLoading: status === AuthStatus.LOADING,
      role: user?.role ?? null,
      signIn,
      signUp,
      signOut,
    }),
    [user, status, signIn, signUp, signOut],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside an <AuthProvider>.');
  return context;
}

/** True when the signed-in user's role is in `roles`. An empty list means anyone. */
export function useHasRole(...roles) {
  const { role } = useAuth();
  if (roles.length === 0) return true;
  return roles.includes(role);
}
