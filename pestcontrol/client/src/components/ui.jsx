import { forwardRef, useCallback, useEffect, useId, useRef, useState } from 'react';
import { statusTone, titleCase } from '../lib/format.js';
import { Icon } from './Icon.jsx';

/**
 * Shared UI primitives.
 *
 * Deliberately small and unopinionated about layout - they render the classes in
 * base.css and hold no data-fetching logic, so a page composes them without
 * inheriting behaviour it did not ask for.
 */

export function Button({
  variant = 'default',
  size,
  loading = false,
  disabled,
  children,
  className = '',
  type = 'button',
  ...rest
}) {
  const classes = [
    'btn',
    variant !== 'default' ? `btn-${variant}` : '',
    size ? `btn-${size}` : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <button type={type} className={classes} disabled={disabled || loading} {...rest}>
      {loading && <span className="spinner" aria-hidden="true" />}
      {children}
    </button>
  );
}

/**
 * A labelled input.
 *
 * `children` is a render function, not an element. That is what lets Field own
 * the wiring (id, aria-describedby, aria-invalid) while the page still supplies
 * the actual control:
 *
 *   <Field label="Email" error={errors.email}>
 *     {(props) => <Input type="email" {...props} />}
 *   </Field>
 *
 * The ids are generated so every control is associated with its label, which is
 * what makes screen readers announce it and makes the label clickable.
 */
export const Field = forwardRef(function Field(
  { label, hint, error, required, children, id, className = '' },
  _ref,
) {
  const generatedId = useId();
  const fieldId = id ?? generatedId;

  // aria-describedby accepts a space-separated list of ids.
  const describedBy = [hint ? `${fieldId}-hint` : null, error ? `${fieldId}-error` : null]
    .filter(Boolean)
    .join(' ');

  return (
    <div className={`field ${className}`}>
      {label && (
        <label className="label" htmlFor={fieldId}>
          {label}
          {required && <span className="req">*</span>}
        </label>
      )}
      {children({
        id: fieldId,
        'aria-describedby': describedBy || undefined,
        'aria-invalid': error ? 'true' : undefined,
      })}
      {hint && !error && (
        <span className="hint" id={`${fieldId}-hint`}>
          {hint}
        </span>
      )}
      {error && (
        <span className="error-text" id={`${fieldId}-error`}>
          {error}
        </span>
      )}
    </div>
  );
});

// forwardRef on the controls: Field hands a ref down so a page can focus() the
// first bad input after a failed submit. Without it React logs a ref warning.
export const Input = forwardRef(function Input(props, ref) {
  return <input type="text" {...props} ref={ref} />;
});

export const Textarea = forwardRef(function Textarea(props, ref) {
  return <textarea {...props} ref={ref} />;
});

export const Select = forwardRef(function Select(
  { options = [], placeholder, children, ...rest },
  ref,
) {
  return (
    <select {...rest} ref={ref}>
      {placeholder && <option value="">{placeholder}</option>}
      {children ??
        options.map((option) => {
          const value = typeof option === 'string' ? option : option.value;
          const label = typeof option === 'string' ? option : option.label;
          return (
            <option key={value} value={value}>
              {label}
            </option>
          );
        })}
    </select>
  );
});

export function Checkbox({ label, ...rest }) {
  const id = useId();
  return (
    <label className="checkbox-row" htmlFor={id}>
      <input type="checkbox" id={id} {...rest} />
      <span>{label}</span>
    </label>
  );
}

export function Card({
  title,
  subtitle,
  actions,
  children,
  footer,
  className = '',
  bodyClass = '',
}) {
  return (
    <section className={`card ${className}`}>
      {(title || actions) && (
        <header className="card-head">
          <div style={{ minWidth: 0 }}>
            {title && <h2>{title}</h2>}
            {subtitle && <div className="sub">{subtitle}</div>}
          </div>
          {actions}
        </header>
      )}
      <div className={`card-body ${bodyClass}`}>{children}</div>
      {footer && <footer className="card-foot">{footer}</footer>}
    </section>
  );
}

/** Page title block: heading, supporting sentence, and right-aligned actions. */
export function PageHeader({ title, subtitle, actions }) {
  return (
    <div className="page-head">
      <div className="page-head-text">
        <h1>{title}</h1>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {actions && <div className="page-head-actions">{actions}</div>}
    </div>
  );
}

export function Stat({ label, value, hint, tone, money = false }) {
  return (
    <div className={`stat ${tone ? `tone-${tone}` : ''}`}>
      <span className="stat-label">{label}</span>
      <span className={`stat-value ${money ? 'money' : ''}`}>{value}</span>
      {hint && <span className="stat-hint">{hint}</span>}
    </div>
  );
}

export function Badge({ tone = 'neutral', children, dot = false }) {
  return <span className={`badge badge-${tone} ${dot ? 'badge-dot' : ''}`}>{children}</span>;
}

/**
 * Renders a raw API status string as a badge. The status -> tone mapping lives in
 * format.js so "what does amber mean" is answered once for the whole app.
 */
export function StatusBadge({ status, tone, children }) {
  if (!status) return <span className="muted">?</span>;
  return <Badge tone={tone ?? statusTone(status)}>{children ?? titleCase(status)}</Badge>;
}

export function Alert({ tone = 'info', title, children }) {
  return (
    <div className={`alert alert-${tone}`} role={tone === 'danger' ? 'alert' : undefined}>
      <div>
        {title && (
          <>
            <strong>{title}</strong>{' '}
          </>
        )}
        {children}
      </div>
    </div>
  );
}

export function EmptyState({ title, children, action }) {
  return (
    <div className="empty">
      <h3>{title}</h3>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}

export function Loading({ label = 'Loading…' }) {
  return (
    <div className="loading-block">
      <span className="spinner spinner-lg" aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}

export function SkeletonRows({ rows = 5, cols = 4 }) {
  return (
    <div className="stack tight" style={{ padding: 'var(--s-4)' }}>
      {Array.from({ length: rows }).map((_, rowIndex) => (
        <div key={rowIndex} className="row tight" style={{ gap: 'var(--s-4)' }}>
          {Array.from({ length: cols }).map((__, colIndex) => (
            <div
              key={colIndex}
              className="skeleton"
              style={{ flex: colIndex === 0 ? 2 : 1, opacity: 1 - rowIndex * 0.12 }}
            />
          ))}
        </div>
      ))}
    </div>
  );
}

/**
 * Modal dialog: closes on Escape and backdrop click, moves focus inside on open,
 * restores it on close, and locks background scroll.
 *
 * onClose is held in a ref rather than listed as an effect dependency. Pages pass
 * inline arrows (`onClose={() => setOpen(false)}`), so a dependency on onClose
 * would tear down and re-run this effect on every render - which restores focus
 * to the trigger and then steals it straight back, leaving the caret bouncing.
 */
export function Modal({ open, onClose, title, children, footer, wide = false }) {
  const panelRef = useRef(null);
  const previouslyFocused = useRef(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) return undefined;

    previouslyFocused.current = document.activeElement;
    const { overflow } = document.body.style;
    document.body.style.overflow = 'hidden';

    // Focus the first control so keyboard users land inside the dialog.
    const focusable = panelRef.current?.querySelector(
      'input, select, textarea, button, [href], [tabindex]:not([tabindex="-1"])',
    );
    focusable?.focus();

    function onKeyDown(event) {
      if (event.key === 'Escape') onCloseRef.current?.();
    }
    document.addEventListener('keydown', onKeyDown);

    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = overflow;
      previouslyFocused.current?.focus?.();
    };
  }, [open]);

  if (!open) return null;

  return (
    <div
      className="modal-scrim"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onCloseRef.current?.();
      }}
    >
      <div
        className={`modal ${wide ? 'wide' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        ref={panelRef}
      >
        <header className="modal-head">
          <h2>{title}</h2>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => onCloseRef.current?.()}
            aria-label="Close"
          >
            ✕
          </Button>
        </header>
        <div className="modal-body">{children}</div>
        {footer && <footer className="modal-foot">{footer}</footer>}
      </div>
    </div>
  );
}

export function ConfirmDialog({ open, onClose, onConfirm, title, message, confirmLabel, tone }) {
  const [pending, setPending] = useState(false);

  const confirm = useCallback(async () => {
    setPending(true);
    try {
      await onConfirm();
      onClose?.();
    } finally {
      setPending(false);
    }
  }, [onConfirm, onClose]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      footer={
        <>
          <Button onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button
            variant={tone === 'danger' ? 'danger' : 'primary'}
            loading={pending}
            onClick={confirm}
          >
            {confirmLabel ?? 'Confirm'}
          </Button>
        </>
      }
    >
      <p>{message}</p>
    </Modal>
  );
}

/** Pager for any { items, meta } list. Hidden when everything fits on one page. */
export function Pagination({ meta, onPage }) {
  const { page = 1, limit = 20, total = 0, totalPages = 1 } = meta ?? {};
  if (!total || totalPages <= 1) return null;

  const first = (page - 1) * limit + 1;
  const last = Math.min(page * limit, total);

  return (
    <div className="pagination">
      <span className="pager-info">
        {first}–{last} of {total.toLocaleString()}
      </span>
      <Button size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>
        <Icon name="chevronLeft" size={16} />
        Previous
      </Button>
      <span className="pager-info nowrap">
        Page {page} of {totalPages}
      </span>
      <Button size="sm" disabled={page >= totalPages} onClick={() => onPage(page + 1)}>
        Next
        <Icon name="chevronRight" size={16} />
      </Button>
    </div>
  );
}

/** Placeholder rows while a list loads, so the table doesn't jump on arrival. */
export function ListStates({ loading, error, empty, isEmpty, children, onRetry, colSpan }) {
  if (loading) return <SkeletonRows rows={6} cols={colSpan ?? 4} />;
  if (error) {
    return (
      <div style={{ padding: 'var(--s-5)' }}>
        <Alert tone="danger" title="Could not load.">
          {error.message ?? 'Please try again.'}
        </Alert>
        {onRetry && (
          <div className="form-actions">
            <Button size="sm" onClick={onRetry}>
              <Icon name="refresh" size={16} />
              Retry
            </Button>
          </div>
        )}
      </div>
    );
  }
  if (isEmpty) return empty;
  return children;
}
/** Simple semantic table wrapper. */
export function Table({ children, className = '' }) {
  return (
    <div className="table-wrap">
      <table className={className}>{children}</table>
    </div>
  );
}

/** Label/value row for detail cards. */
export function Detail({ label, value, children, tone }) {
  const content = children ?? value;
  return (
    <div className="detail">
      <dt className="stat-label">{label}</dt>
      <dd className={tone ? 'tone-' + tone : undefined}>
        {content ?? <span className="muted">?</span>}
      </dd>
    </div>
  );
}
