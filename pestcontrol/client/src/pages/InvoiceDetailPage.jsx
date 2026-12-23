import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';

import { useAuth } from '../lib/auth-context.jsx';
import { useApi } from '../lib/hooks.js';
import { invoiceApi } from '../lib/api-domains.js';
import { formatDate, formatDateTime, formatMoney, statusTone, titleCase } from '../lib/format.js';
import {
  Alert,
  Badge,
  Button,
  Card,
  Detail,
  Field,
  Input,
  ListStates,
  Modal,
  PageHeader,
  Table,
  Textarea,
} from '../components/ui.jsx';
import { toast } from '../components/toast.jsx';

const PAYMENT_METHODS = ['CASH', 'MOBILE_MONEY', 'BANK_TRANSFER', 'CARD', 'CREDIT'];

// A draft has no legal existence yet, an issued one does, and a paid or void one
// is a closed document. The buttons are derived from this rather than scattered
// through the page so the states stay consistent with the server's own guards.
const STATUS = {
  DRAFT: { canIssue: true, canPay: false, canVoid: true },
  ISSUED: { canIssue: false, canPay: true, canVoid: true },
  PARTIALLY_PAID: { canIssue: false, canPay: true, canVoid: false },
  OVERDUE: { canIssue: false, canPay: true, canVoid: false },
  PAID: { canIssue: false, canPay: false, canVoid: false },
  VOID: { canIssue: false, canPay: false, canVoid: false },
};

export function InvoiceDetailPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const isOffice = user?.role === 'ADMIN' || user?.role === 'DISPATCHER';

  const invoice = useApi(() => invoiceApi.get(id), [id]);
  const [dialog, setDialog] = useState(null);

  const data = invoice.data;
  const rights = data ? (STATUS[data.status] ?? {}) : {};

  async function act(run, message) {
    const result = await run();
    if (result.ok) {
      toast.success(message);
      setDialog(null);
      // The invoice AND its payments both change, and the balance is derived
      // server-side, so nothing here is patched locally - the invoice is re-read.
      invoice.reload();
    } else {
      toast.error(result.error.message);
    }
    return result;
  }

  if (invoice.loading) {
    return (
      <Card>
        <ListStates {...invoice} />
      </Card>
    );
  }

  if (invoice.error) {
    return (
      <>
        <PageHeader title="Invoice" />
        <Alert tone="danger" title="Could not load this invoice">
          {invoice.error.message}
        </Alert>
      </>
    );
  }

  const balance = Number(data.balance);

  return (
    <>
      <PageHeader
        title={data.number}
        description={data.customer?.name}
        back="/invoices"
        actions={
          isOffice && (
            <>
              {rights.canIssue && <Button onClick={() => setDialog('issue')}>Issue</Button>}
              {rights.canPay && balance > 0 && (
                <Button onClick={() => setDialog('pay')}>Record payment</Button>
              )}
              {rights.canVoid && (
                <Button variant="secondary" onClick={() => setDialog('void')}>
                  Void
                </Button>
              )}
            </>
          )
        }
      />

      <div className="row wrap gap-sm">
        <Badge tone={statusTone(data.status)}>{titleCase(data.status)}</Badge>
        {data.status === 'DRAFT' && (
          <span className="muted small">Not yet sent. The customer cannot see it.</span>
        )}
        {data.status === 'OVERDUE' && <span className="danger small">Past its due date.</span>}
      </div>

      <div className="grid grid-2">
        <Card title="Invoice">
          <Detail label="Customer">
            {isOffice ? (
              <Link to={`/customers/${data.customerId}`} className="link">
                {data.customer?.name}
              </Link>
            ) : (
              data.customer?.name
            )}
          </Detail>
          <Detail label="Site" value={data.location?.label ?? '—'} />
          {data.job && (
            <Detail label="Visit">
              <Link to={`/jobs/${data.job.id}`} className="link mono">
                {data.job.reference}
              </Link>
              {data.job.serviceActivity && ` · ${data.job.serviceActivity.name}`}
            </Detail>
          )}
          <Detail label="Issued" value={data.issuedAt ? formatDate(data.issuedAt) : 'Not issued'} />
          <Detail label="Due" value={data.dueAt ? formatDate(data.dueAt) : '—'} />
          <Detail label="Paid in full" value={data.paidAt ? formatDate(data.paidAt) : '—'} />
          {(data.periodStart || data.periodEnd) && (
            <Detail
              label="Period"
              value={`${formatDate(data.periodStart)} – ${formatDate(data.periodEnd)}`}
            />
          )}
          {data.notes && <Detail label="Notes" value={data.notes} />}
          {data.createdBy && <Detail label="Raised by" value={data.createdBy.name} />}
        </Card>

        <Card title="Amounts">
          <table className="amounts">
            <tbody>
              <tr>
                <th>Subtotal</th>
                <td className="num">{formatMoney(data.subtotal, data.currency)}</td>
              </tr>
              {Number(data.discount) > 0 && (
                <tr>
                  <th>Discount</th>
                  <td className="num">-{formatMoney(data.discount, data.currency)}</td>
                </tr>
              )}
              <tr>
                <th>
                  Tax
                  {data.taxRate != null && <span className="muted small"> ({data.taxRate}%)</span>}
                </th>
                <td className="num">{formatMoney(data.taxAmount, data.currency)}</td>
              </tr>
              <tr className="strong">
                <th>Total</th>
                <td className="num">{formatMoney(data.total, data.currency)}</td>
              </tr>
              <tr>
                <th>Paid</th>
                <td className="num">{formatMoney(data.amountPaid, data.currency)}</td>
              </tr>
              <tr className="strong">
                <th>Balance</th>
                <td className={`num ${balance > 0 ? 'danger' : 'success'}`}>
                  {formatMoney(data.balance, data.currency)}
                </td>
              </tr>
            </tbody>
          </table>
        </Card>
      </div>

      <Card title={`Payments (${data.payments?.length ?? 0})`}>
        {!data.payments?.length ? (
          <p className="muted">Nothing received against this invoice.</p>
        ) : (
          <Table>
            <thead>
              <tr>
                <th>Paid</th>
                <th>Method</th>
                <th>Reference</th>
                <th>Notes</th>
                {isOffice && <th />}
              </tr>
            </thead>
            <tbody>
              {data.payments.map((p) => (
                <tr key={p.id}>
                  <td>{formatDateTime(p.paidAt)}</td>
                  <td>{titleCase(p.method)}</td>
                  <td className="mono">{p.reference ?? '—'}</td>
                  <td>{p.notes ?? '—'}</td>
                  {isOffice && (
                    <td>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          act(() => invoiceApi.deletePayment(id, p.id), 'Payment reversed.')
                        }
                      >
                        Reverse
                      </Button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      {dialog === 'pay' && (
        <PaymentDialog
          invoice={data}
          onClose={() => setDialog(null)}
          onSubmit={(body) => act(() => invoiceApi.recordPayment(id, body), 'Payment recorded.')}
        />
      )}

      {dialog === 'issue' && (
        <IssueDialog
          onClose={() => setDialog(null)}
          onSubmit={(body) => act(() => invoiceApi.issue(id, body), 'Invoice issued.')}
        />
      )}

      {dialog === 'void' && (
        <VoidDialog
          onClose={() => setDialog(null)}
          onSubmit={(body) => act(() => invoiceApi.void(id, body), 'Invoice voided.')}
        />
      )}
    </>
  );
}

/**
 * Record a payment.
 *
 * Amount defaults to the full balance because that is what is being keyed in
 * roughly nine cases out of ten, and it is a string default, not a number: the
 * balance arrives as a decimal string and coercing it to a float here is how a
 * part-paisa error becomes a customer dispute.
 */
function PaymentDialog({ invoice, onClose, onSubmit }) {
  const [form, setForm] = useState({
    amount: String(invoice.balance ?? ''),
    method: 'BANK_TRANSFER',
    reference: '',
    paidAt: '',
    notes: '',
  });
  const [pending, setPending] = useState(false);

  const amount = Number(form.amount);
  const invalid = !form.amount || Number.isNaN(amount) || amount <= 0;
  const overpay = amount > Number(invoice.balance);

  async function submit() {
    setPending(true);
    await onSubmit({
      // Sent as a string; the server converts to Decimal and refuses zero.
      amount: form.amount,
      method: form.method,
      reference: form.reference.trim() || undefined,
      // Absent means "now". Supplied only for a cheque dated earlier.
      paidAt: form.paidAt ? new Date(form.paidAt).toISOString() : undefined,
      notes: form.notes.trim() || undefined,
    });
    setPending(false);
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={`Record a payment on ${invoice.number}`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button loading={pending} disabled={invalid} onClick={submit}>
            Record payment
          </Button>
        </>
      }
    >
      <div className="stack">
        <Alert tone="info">
          Balance outstanding: <strong>{formatMoney(invoice.balance, invoice.currency)}</strong>.
          The invoice status and balance are recalculated by the server when this is saved.
        </Alert>
        <Field label="Amount" required error={overpay ? 'More than the balance due.' : undefined}>
          {() => (
            <Input
              inputMode="decimal"
              value={form.amount}
              onChange={(e) => setForm({ ...form, amount: e.target.value })}
            />
          )}
        </Field>
        <Field label="Method" required>
          {() => (
            <select
              className="control"
              value={form.method}
              onChange={(e) => setForm({ ...form, method: e.target.value })}
            >
              {PAYMENT_METHODS.map((m) => (
                <option key={m} value={m}>
                  {titleCase(m)}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Reference" hint="Bank or MDA transaction id. Searched during reconciliation.">
          {() => (
            <Input
              value={form.reference}
              onChange={(e) => setForm({ ...form, reference: e.target.value })}
            />
          )}
        </Field>
        <Field
          label="Paid on"
          hint="Leave as now unless the money arrived earlier - a cheque dated last week banked today."
        >
          {() => (
            <Input
              type="date"
              max={formatDate(new Date())}
              value={form.paidAt}
              onChange={(e) => setForm({ ...form, paidAt: e.target.value })}
            />
          )}
        </Field>
        <Field label="Notes">
          {() => (
            <Textarea
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
            />
          )}
        </Field>
      </div>
    </Modal>
  );
}

function IssueDialog({ onClose, onSubmit }) {
  // The body is optional: omitting dueAt means the server's standard 30 days.
  const [dueAt, setDueAt] = useState('');
  const [pending, setPending] = useState(false);

  async function submit() {
    setPending(true);
    await onSubmit(dueAt ? { dueAt: new Date(`${dueAt}T23:59`).toISOString() } : {});
    setPending(false);
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Issue invoice"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button loading={pending} onClick={submit}>
            Issue
          </Button>
        </>
      }
    >
      <div className="stack">
        <Alert tone="warning">
          Issuing makes this a document the customer can hold and the ledger records. It cannot be
          edited afterwards - only voided.
        </Alert>
        <Field label="Due date" hint="Leave blank for our standard 30 days.">
          {() => <Input type="date" value={dueAt} onChange={(e) => setDueAt(e.target.value)} />}
        </Field>
      </div>
    </Modal>
  );
}

function VoidDialog({ onClose, onSubmit }) {
  const [reason, setReason] = useState('');
  const [pending, setPending] = useState(false);

  async function submit() {
    setPending(true);
    await onSubmit({ reason: reason.trim() });
    setPending(false);
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Void invoice"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="danger" loading={pending} disabled={!reason.trim()} onClick={submit}>
            Void invoice
          </Button>
        </>
      }
    >
      <div className="stack">
        <Alert tone="danger">
          This cancels a document the customer may already have. A reason is required and is kept
          with the record.
        </Alert>
        <Field label="Reason" required>
          {() => <Textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />}
        </Field>
      </div>
    </Modal>
  );
}
