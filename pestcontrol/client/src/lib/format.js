/**
 * Display formatters.
 *
 * Money is the one that matters. The API returns Decimal columns as STRINGS
 * ("96.75") precisely so precision survives the wire, and it is tempting to reach
 * for Number() or parseFloat() on them. That is fine for DISPLAY (a float has far
 * more precision than 2dp money needs) and wrong for anything that gets sent
 * back, which is why every value passed to an input here stays a string. The API
 * re-derives all totals server-side regardless; the client never computes money.
 */

const CURRENCY_SYMBOLS = { NGN: '₦', USD: '$', GBP: '£', EUR: '€' };

export function formatMoney(value, currency = 'NGN') {
  if (value === null || value === undefined || value === '') return '—';
  const amount = Number(value);
  if (Number.isNaN(amount)) return '—';
  const symbol = CURRENCY_SYMBOLS[currency] ?? `${currency} `;
  return `${symbol}${amount.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString(undefined, {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function formatDateTime(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString(undefined, {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatTime(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

/** "in 3 days" / "2 days ago". Used all over the complaint and job screens. */
export function relativeTime(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';

  const diffMs = date.getTime() - Date.now();
  const absMs = Math.abs(diffMs);
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;

  const format = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });

  if (absMs < minute) return 'just now';
  if (absMs < hour) return format.format(Math.round(diffMs / minute), 'minute');
  if (absMs < day) return format.format(Math.round(diffMs / hour), 'hour');
  if (absMs < 30 * day) return format.format(Math.round(diffMs / day), 'day');
  if (absMs < 365 * day) return format.format(Math.round(diffMs / (30 * day)), 'month');
  return format.format(Math.round(diffMs / (365 * day)), 'year');
}

/** YYYY-MM-DD in LOCAL time, for <input type="date">. Not toISOString(). */
export function toDateInput(value) {
  const date = value ? new Date(value) : new Date();
  if (Number.isNaN(date.getTime())) return '';
  const offsetMs = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offsetMs).toISOString().slice(0, 10);
}

/** Combines a date input with a clock for the datetime-local inputs. */
export function toDateTimeInput(value) {
  const date = value ? new Date(value) : new Date();
  if (Number.isNaN(date.getTime())) return '';
  const offsetMs = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offsetMs).toISOString().slice(0, 16);
}

export function titleCase(value) {
  if (!value) return '';
  return String(value)
    .toLowerCase()
    .split(/[\s_]+/)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

export function initials(name) {
  if (!name) return '?';
  return String(name)
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join('');
}

/**
 * The tone a status badge should use. Keeping this in one table means "what does
 * amber mean" is answered once for the whole app instead of per screen.
 */
const STATUS_TONES = {
  // JobStatus
  SCHEDULED: 'neutral',
  DISPATCHED: 'info',
  EN_ROUTE: 'info',
  IN_PROGRESS: 'warning',
  COMPLETED: 'success',
  CANCELLED: 'muted',
  NO_SHOW: 'warning',
  // ComplaintStatus
  OPEN: 'warning',
  ACKNOWLEDGED: 'info',
  INVESTIGATING: 'info',
  ACTION_PLANNED: 'info',
  RESOLVED: 'success',
  CLOSED: 'muted',
  REJECTED: 'muted',
  // InvoiceStatus
  DRAFT: 'neutral',
  ISSUED: 'info',
  PARTIALLY_PAID: 'warning',
  PAID: 'success',
  OVERDUE: 'danger',
  VOID: 'muted',
  // ContractStatus
  EXPIRED: 'muted',
  SUSPENDED: 'warning',
  // CustomerStatus
  PROSPECT: 'neutral',
  CHURNED: 'muted',
  // UserStatus
  DISABLED: 'muted',
  // PaymentStatus
  PENDING: 'warning',
  FAILED: 'danger',
  REFUNDED: 'muted',
};

export function statusTone(status) {
  return STATUS_TONES[status] ?? 'neutral';
}

export function pluralize(count, singular, plural) {
  return `${count} ${count === 1 ? singular : (plural ?? `${singular}s`)}`;
}
