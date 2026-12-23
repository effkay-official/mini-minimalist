import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../lib/auth-context.jsx';
import { errorMessage } from '../lib/hooks.js';
import { fieldErrors } from '../lib/api.js';
import { Button, Field, Input, Alert } from '../components/ui.jsx';

/**
 * Customer self-registration.
 *
 * This creates a CUSTOMER portal login only - staff are created by an admin from
 * the Staff screen, because choosing your own role would be a privilege
 * escalation. The public register route has no role field by design.
 *
 * Registering does NOT sign the user in: the API returns the created user without
 * tokens. We send them to the login page with a success message rather than
 * minting a session, so the one auth path is always exercised.
 */
export function RegisterPage() {
  const { signUp } = useAuth();
  const navigate = useNavigate();

  const [form, setForm] = useState({
    name: '',
    email: '',
    password: '',
    customerCode: '',
    phone: '',
  });
  const [error, setError] = useState(null);
  const [fieldError, setFieldError] = useState({});
  const [pending, setPending] = useState(false);

  function update(key) {
    return (event) => setForm((current) => ({ ...current, [key]: event.target.value }));
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setPending(true);
    setError(null);
    setFieldError({});
    try {
      // Blank optional fields are dropped rather than sent as "", because the
      // server treats "" and undefined the same but a stray "" in customerCode
      // reads as a malformed code.
      const payload = {
        name: form.name.trim(),
        email: form.email.trim(),
        password: form.password,
      };
      if (form.customerCode.trim()) payload.customerCode = form.customerCode.trim();
      if (form.phone.trim()) payload.phone = form.phone.trim();

      await signUp(payload);
      navigate('/login', {
        replace: true,
        state: { registered: form.email.trim() },
      });
    } catch (caught) {
      setError(caught);
      setFieldError(fieldErrors(caught));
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
            <small>Create your portal account</small>
          </span>
        </div>

        {error && (
          <Alert tone="danger" title="Could not create the account.">
            {errorMessage(error)}
          </Alert>
        )}

        <form className="stack" onSubmit={handleSubmit} noValidate>
          <Field label="Full name" required error={fieldError.name}>
            {(props) => (
              <Input
                {...props}
                autoComplete="name"
                autoFocus
                value={form.name}
                onChange={update('name')}
                required
              />
            )}
          </Field>

          <Field label="Email" required error={fieldError.email}>
            {(props) => (
              <Input
                {...props}
                type="email"
                autoComplete="username"
                value={form.email}
                onChange={update('email')}
                required
              />
            )}
          </Field>

          <Field
            label="Password"
            required
            error={fieldError.password}
            hint="At least 8 characters."
          >
            {(props) => (
              <Input
                {...props}
                type="password"
                autoComplete="new-password"
                value={form.password}
                onChange={update('password')}
                required
              />
            )}
          </Field>

          <Field
            label="Customer code"
            error={fieldError.customerCode}
            hint="Optional. If you have a code from your service contract, enter it to link your account."
          >
            {(props) => (
              <Input {...props} value={form.customerCode} onChange={update('customerCode')} />
            )}
          </Field>

          <Field label="Phone" error={fieldError.phone} hint="Optional.">
            {(props) => (
              <Input
                {...props}
                type="tel"
                autoComplete="tel"
                value={form.phone}
                onChange={update('phone')}
              />
            )}
          </Field>

          <Button type="submit" variant="primary" size="lg" loading={pending} className="btn-block">
            Create account
          </Button>
        </form>

        <p className="center muted" style={{ fontSize: 'var(--fs-sm)' }}>
          Already have an account? <Link to="/login">Sign in</Link>
        </p>
      </div>
    </div>
  );
}
