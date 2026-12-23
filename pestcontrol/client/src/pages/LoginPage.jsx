import { useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useAuth, AuthStatus } from '../lib/auth-context.jsx';
import { errorMessage } from '../lib/hooks.js';
import { homePathForRole } from '../navigation.js';
import { Button, Field, Input, Alert } from '../components/ui.jsx';

/**
 * Login.
 *
 * The demo-account buttons are deliberate, not scaffolding left behind. This is a
 * portfolio/demo build against a seeded database, and making a reviewer type four
 * different credentials to see the role differences would bury the thing worth
 * looking at. They fill the form rather than signing in directly so the normal
 * submit path is still exercised.
 */
const DEMO_ACCOUNTS = [
  { role: 'Admin', email: 'admin@pestcontrol.test', what: 'Everything' },
  { role: 'Dispatcher', email: 'dispatch@pestcontrol.test', what: 'Scheduling' },
  { role: 'Technician', email: 'tech@pestcontrol.test', what: 'Field queue' },
  { role: 'Customer', email: 'customer@pestcontrol.test', what: 'Portal' },
];

const DEMO_PASSWORD = 'Password123!';

export function LoginPage() {
  const { signIn, isAuthenticated, role, status } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState(null);
  const [pending, setPending] = useState(false);

  // Where to go after signing in: back where they were headed, or their role's
  // home. Set by the guard in App.jsx when it redirects an anonymous user.
  const from = location.state?.from?.pathname;

  if (status === AuthStatus.AUTHENTICATED && isAuthenticated) {
    return <Navigate to={from ?? homePathForRole(role)} replace />;
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setPending(true);
    setError(null);
    try {
      const user = await signIn(email.trim(), password);
      navigate(from ?? homePathForRole(user.role), { replace: true });
    } catch (caught) {
      setError(caught);
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="auth-page">
      <div className="auth-card">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            PC
          </span>
          <span className="brand-text">
            Pestcontrol
            <small>Field service management</small>
          </span>
        </div>

        {error && (
          <Alert tone="danger" title="Could not sign in.">
            {errorMessage(error)}
          </Alert>
        )}

        <form className="stack" onSubmit={handleSubmit} noValidate>
          <Field label="Work email" required>
            {(props) => (
              <Input
                {...props}
                type="email"
                autoComplete="username"
                autoFocus
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                required
              />
            )}
          </Field>

          <Field label="Password" required>
            {(props) => (
              <Input
                {...props}
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
              />
            )}
          </Field>

          <Button type="submit" variant="primary" size="lg" loading={pending} className="btn-block">
            Sign in
          </Button>
        </form>

        <div className="divider">or use a demo account</div>

        <div className="demo-accounts">
          {DEMO_ACCOUNTS.map((account) => (
            <button
              key={account.email}
              type="button"
              onClick={() => {
                setEmail(account.email);
                setPassword(DEMO_PASSWORD);
                setError(null);
              }}
            >
              <span className="who">{account.role}</span>
              <span className="what">{account.what}</span>
            </button>
          ))}
        </div>

        <p className="center muted" style={{ fontSize: 'var(--fs-sm)' }}>
          New customer? <Link to="/register">Create an account</Link>
        </p>
      </div>
    </div>
  );
}
