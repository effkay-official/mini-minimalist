import { useState } from 'react';
import { useApi, useMutation } from '../lib/hooks.js';
import { contractApi, customerApi } from '../lib/api-domains.js';
import { formatDate, statusTone, titleCase } from '../lib/format.js';
import {
  Badge,
  Button,
  Card,
  Field,
  Input,
  ListStates,
  Modal,
  PageHeader,
  Select,
  Table,
} from '../components/ui.jsx';
import { toast } from '../components/toast.jsx';

const STATUSES = ['DRAFT', 'ACTIVE', 'EXPIRED', 'SUSPENDED', 'CANCELLED'];
const FREQUENCIES = [
  'WEEKLY',
  'FORTNIGHTLY',
  'MONTHLY',
  'QUARTERLY',
  'BIANNUAL',
  'ANNUAL',
  'ON_DEMAND',
];

export function ContractsPage() {
  const list = useApi(() => contractApi.list({ limit: 100 }), []);
  const [dialog, setDialog] = useState(null);
  const items = list.data?.items ?? [];

  return (
    <>
      <PageHeader
        title="Contracts"
        description="Recurring service agreements and their schedules."
        actions={<Button onClick={() => setDialog({})}>New contract</Button>}
      />
      <Card>
        <ListStates
          loading={list.loading}
          error={list.error}
          isEmpty={items.length === 0}
          onRetry={list.reload}
          empty={<p className="muted">No contracts yet.</p>}
        >
          <Table>
            <thead>
              <tr>
                <th>Code</th>
                <th>Customer</th>
                <th>Name</th>
                <th>Status</th>
                <th>Frequency</th>
                <th>Period</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {items.map((c) => (
                <tr key={c.id}>
                  <td className="mono">{c.code}</td>
                  <td>{c.customer?.name ?? '—'}</td>
                  <td>{c.name}</td>
                  <td>
                    <Badge tone={statusTone(c.status)}>{titleCase(c.status)}</Badge>
                  </td>
                  <td>{titleCase(c.frequency)}</td>
                  <td>
                    {formatDate(c.startDate)} – {c.endDate ? formatDate(c.endDate) : 'open'}
                  </td>
                  <td>
                    <Button size="sm" variant="secondary" onClick={() => setDialog(c)}>
                      Edit
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </ListStates>
      </Card>
      {dialog !== null && (
        <ContractDialog
          initial={dialog.id ? dialog : null}
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            list.reload();
          }}
        />
      )}
    </>
  );
}

function ContractDialog({ initial, onClose, onSaved }) {
  const customers = useApi(() => customerApi.list({ limit: 100 }), [], { skip: !!initial });
  const [form, setForm] = useState({
    customerId: initial?.customerId ?? '',
    name: initial?.name ?? '',
    status: initial?.status ?? 'DRAFT',
    frequency: initial?.frequency ?? 'MONTHLY',
    startDate: initial?.startDate ? String(initial.startDate).slice(0, 10) : '',
    endDate: initial?.endDate ? String(initial.endDate).slice(0, 10) : '',
    value: initial?.value != null ? String(initial.value) : '',
    notes: initial?.notes ?? '',
  });
  const save = useMutation((body) =>
    initial ? contractApi.update(initial.id, body) : contractApi.create(body),
  );

  async function submit() {
    const body = {
      ...(initial ? {} : { customerId: form.customerId }),
      name: form.name.trim(),
      status: form.status,
      frequency: form.frequency,
      startDate: form.startDate ? new Date(form.startDate).toISOString() : undefined,
      endDate: form.endDate ? new Date(form.endDate).toISOString() : undefined,
      value: form.value.trim() ? form.value.trim() : undefined,
      notes: form.notes.trim() || undefined,
    };
    const r = await save.run(body);
    if (!r.ok) {
      toast.error(r.error.message);
      return;
    }
    toast.success(initial ? 'Contract updated.' : 'Contract created.');
    onSaved();
  }

  const invalid = (!initial && !form.customerId) || !form.name.trim() || !form.startDate;

  return (
    <Modal
      open
      onClose={onClose}
      title={initial ? 'Edit contract' : 'New contract'}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button loading={save.pending} disabled={invalid} onClick={submit}>
            Save
          </Button>
        </>
      }
    >
      <div className="stack">
        {!initial && (
          <Field label="Customer" required>
            {() => (
              <Select
                value={form.customerId}
                onChange={(e) => setForm({ ...form, customerId: e.target.value })}
                placeholder={customers.loading ? 'Loading...' : 'Select a customer'}
                options={(customers.data?.items ?? []).map((c) => ({ value: c.id, label: c.name }))}
              />
            )}
          </Field>
        )}
        <Field label="Name" required>
          {() => (
            <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          )}
        </Field>
        <div className="grid grid-2">
          <Field label="Status">
            {() => (
              <Select
                value={form.status}
                onChange={(e) => setForm({ ...form, status: e.target.value })}
                options={STATUSES.map((s) => ({ value: s, label: titleCase(s) }))}
              />
            )}
          </Field>
          <Field label="Frequency">
            {() => (
              <Select
                value={form.frequency}
                onChange={(e) => setForm({ ...form, frequency: e.target.value })}
                options={FREQUENCIES.map((f) => ({ value: f, label: titleCase(f) }))}
              />
            )}
          </Field>
        </div>
        <div className="grid grid-2">
          <Field label="Start date" required>
            {() => (
              <Input
                type="date"
                value={form.startDate}
                onChange={(e) => setForm({ ...form, startDate: e.target.value })}
              />
            )}
          </Field>
          <Field label="End date">
            {() => (
              <Input
                type="date"
                value={form.endDate}
                onChange={(e) => setForm({ ...form, endDate: e.target.value })}
              />
            )}
          </Field>
        </div>
        <Field label="Contract value">
          {() => (
            <Input
              inputMode="decimal"
              value={form.value}
              onChange={(e) => setForm({ ...form, value: e.target.value })}
              placeholder="0.00"
            />
          )}
        </Field>
        <Field label="Notes">
          {() => (
            <Input
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
            />
          )}
        </Field>
      </div>
    </Modal>
  );
}
