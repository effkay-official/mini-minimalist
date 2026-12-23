import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth, AuthStatus } from '../lib/auth-context.jsx';
import { homePathForRole } from '../navigation.js';
import { Loading, EmptyState } from './ui.jsx';

/**
 * Requires a session. Renders a splash while the session is being confirmed, which
 * is the whole reason auth status is a three-state machine: without it, every hard
 * refresh would flash the login page before /auth/me answers.
 */
export function RequireAuth() {
  const { status } = useAuth();
  const location = useLocation();

  if (status === AuthStatus.LOADING) {
    return (
      <div className="auth-page">
        <Loading label="Restoring your session…" />
      </div>
    );
  }

  if (status !== AuthStatus.AUTHENTICATED) {
    // Remember where they were going so login can send them back. `replace` stops
    // the protected URL piling up in history behind the login screen.
    return <Navigate to="/login" replace state={{ from: location }} />;
  }

  return <Outlet />;
}

/**
 * Role gate for a single route. Purely a UX guard - the API enforces the same
 * rule at the service layer. Its job is to show a clear "not for you" instead of
 * a screen that loads and then fails every request.
 */
export function RequireRole({ roles }) {
  const { role } = useAuth();

  if (!roles.includes(role)) {
    return (
      <EmptyState title="Not available for your role">
        {`This area is for ${roles.map((item) => item.toLowerCase()).join(' and ')} users. `}
        If you think you should have access, ask an administrator.
      </EmptyState>
    );
  }

  return <Outlet />;
}

/** Sends a signed-in user to their role's home from a bare index route. */
export function RoleHomeRedirect() {
  const { role } = useAuth();
  return <Navigate to={homePathForRole(role)} replace />;
}
