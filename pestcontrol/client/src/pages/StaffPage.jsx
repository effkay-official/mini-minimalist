import { useState } from 'react';
import { useApi, useMutation } from '../lib/hooks.js';
import { staffApi } from '../lib/api-domains.js';
import { statusTone, titleCase } from '../lib/format.js';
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

const ROLES = ['ADMIN', 'DISPATCHER', 'TECHNICIAN'];
const STATUSES = ['ACTIVE', 'SUSPENDED', 'DISABLED'];

export function StaffPage() {
  const list = useApi(() => staffApi.list({ limit: 100 }), []);
  const [dialog, setDialog] = useState(null);
  const items = list.data?.items ?? [];

  return (
    <>
      <PageHeader
        title="Staff"
        description="User accounts and access."
        actions={<Button onClick={() => setDialog({})}>Add staff member</Button>}
      />
      <Card>
        <ListStates
          loading={list.loading}
          error={list.error}
          isEmpty={items.length === 0}
          onRetry={list.reload}
          empty={<p className="muted">No staff accounts.</p>}
        >
          <Table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Email</th>
                <th>Role</th>
                <th>Status</th>
                <th>Phone</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {items.map((s) => (
                <tr key={s.id}>
                  <td>
                    <strong>{s.name}</strong>
                  </td>
                  <td>{s.email}</td>
                  <td>
                    <Badge tone="muted">{titleCase(s.role)}</Badge>
                  </td>
                  <td>
                    <Badge tone={statusTone(s.status)}>{titleCase(s.status)}</Badge>
                  </td>
                  <td>{s.phone ?? '—'}</td>
                  <td>
                    <Button size="sm" variant="secondary" onClick={() => setDialog(s)}>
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
        <StaffDialog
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

function StaffDialog({ initial, onClose, onSaved }) {
  const [form, setForm] = useState({
    name: initial?.name ?? '',
    email: initial?.email ?? '',
    phone: initial?.phone ?? '',
    role: initial?.role ?? 'TECHNICIAN',
    status: initial?.status ?? 'ACTIVE',
    password: '',
  });
  const save = useMutation((body) =>
    initial ? staffApi.update(initial.id, body) : staffApi.create(body),
  );

  async function submit() {
    const body = {
      name: form.name.trim(),
      email: form.email.trim(),
      phone: form.phone.trim() || undefined,
      role: form.role,
      ...(initial ? { status: form.status } : { password: form.password }),
      // On edit, only send password when the admin typed one.
      ...(initial && form.password ? { password: form.password } : {}),
    };
    const r = await save.run(body);
    if (!r.ok) {
      toast.error(r.error.message);
      return;
    }
    toast.success(initial ? 'Staff updated.' : 'Staff member created.');
    onSaved();
  }

  const invalid = !form.name.trim() || !form.email.trim() || (!initial && form.password.length < 8);

  return (
    <Modal
      open
      onClose={onClose}
      title={initial ? 'Edit staff member' : 'Add staff member'}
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
        <Field label="Name" required>
          {() => (
            <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          )}
        </Field>
        <Field label="Email" required>
          {() => (
            <Input
              type="email"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
            />
          )}
        </Field>
        <Field label="Phone">
          {() => (
            <Input
              type="tel"
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
            />
          )}
        </Field>
        <div className="grid grid-2">
          <Field label="Role" required>
            {() => (
              <Select
                value={form.role}
                onChange={(e) => setForm({ ...form, role: e.target.value })}
                options={ROLES.map((r) => ({ value: r, label: titleCase(r) }))}
              />
            )}
          </Field>
          {initial && (
            <Field label="Status">
              {() => (
                <Select
                  value={form.status}
                  onChange={(e) => setForm({ ...form, status: e.target.value })}
                  options={STATUSES.map((s) => ({ value: s, label: titleCase(s) }))}
                />
              )}
            </Field>
          )}
        </div>
        <Field
          label={initial ? 'New password (leave blank to keep)' : 'Password'}
          required={!initial}
          hint={initial ? 'Only set this to reset the password.' : 'At least 8 characters.'}
        >
          {() => (
            <Input
              type="password"
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
              autoComplete="new-password"
            />
          )}
        </Field>
      </div>
    </Modal>
  );
}
