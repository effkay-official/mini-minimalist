import { useState } from 'react';
import { useApi, useMutation } from '../lib/hooks.js';
import { activityApi } from '../lib/api-domains.js';
import { titleCase } from '../lib/format.js';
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
  Textarea,
} from '../components/ui.jsx';
import { toast } from '../components/toast.jsx';

export function ActivitiesPage() {
  const list = useApi(() => activityApi.list({ limit: 100 }), []);
  const [dialog, setDialog] = useState(null);
  const items = list.data?.items ?? [];

  return (
    <>
      <PageHeader
        title="Service catalog"
        description="Activities the company can book and bill."
        actions={<Button onClick={() => setDialog({})}>Add activity</Button>}
      />
      <Card>
        <ListStates
          loading={list.loading}
          error={list.error}
          isEmpty={items.length === 0}
          onRetry={list.reload}
          empty={<p className="muted">No activities yet.</p>}
        >
          <Table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Code</th>
                <th>Category</th>
                <th>Price</th>
                <th>Duration</th>
                <th>Active</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {items.map((a) => (
                <tr key={a.id}>
                  <td>
                    <strong>{a.name}</strong>
                    {a.description && <div className="muted small truncate">{a.description}</div>}
                  </td>
                  <td className="mono">{a.code}</td>
                  <td>{titleCase(a.category ?? '—')}</td>
                  <td className="num">
                    {a.price != null ? `$${Number(a.price).toFixed(2)}` : '—'}
                  </td>
                  <td>{a.estimatedMinutes ? `${a.estimatedMinutes} min` : '—'}</td>
                  <td>
                    {a.isActive ? (
                      <Badge tone="success">Active</Badge>
                    ) : (
                      <Badge tone="muted">Inactive</Badge>
                    )}
                  </td>
                  <td>
                    <Button size="sm" variant="secondary" onClick={() => setDialog(a)}>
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
        <ActivityDialog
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

function ActivityDialog({ initial, onClose, onSaved }) {
  const [form, setForm] = useState({
    name: initial?.name ?? '',
    code: initial?.code ?? '',
    category: initial?.category ?? 'GENERAL_PEST',
    description: initial?.description ?? '',
    price: initial?.price != null ? String(initial.price) : '',
    estimatedMinutes: initial?.estimatedMinutes != null ? String(initial.estimatedMinutes) : '',
    requiresCertification: initial?.requiresCertification ?? false,
    isActive: initial?.isActive ?? true,
  });
  const save = useMutation((body) =>
    initial ? activityApi.update(initial.id, body) : activityApi.create(body),
  );

  async function submit() {
    const body = {
      name: form.name.trim(),
      code: form.code.trim(),
      category: form.category,
      description: form.description.trim() || undefined,
      // Money as string to preserve decimal precision on the wire.
      price: form.price.trim() ? form.price.trim() : undefined,
      estimatedMinutes: form.estimatedMinutes ? Number(form.estimatedMinutes) : undefined,
      requiresCertification: form.requiresCertification,
      isActive: form.isActive,
    };
    const r = await save.run(body);
    if (!r.ok) {
      toast.error(r.error.message);
      return;
    }
    toast.success(initial ? 'Activity updated.' : 'Activity created.');
    onSaved();
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={initial ? 'Edit activity' : 'Add activity'}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            loading={save.pending}
            disabled={!form.name.trim() || !form.code.trim()}
            onClick={submit}
          >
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
        <div className="grid grid-2">
          <Field label="Code" required>
            {() => (
              <Input
                value={form.code}
                onChange={(e) => setForm({ ...form, code: e.target.value })}
                placeholder="e.g. GPC-GEN"
              />
            )}
          </Field>
          <Field label="Category">
            {() => (
              <Select
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value })}
                options={[
                  'GENERAL_PEST',
                  'TERMITE',
                  'RODENT',
                  'FUMIGATION',
                  'INSPECTION',
                  'SPECIALIST',
                ].map((v) => ({ value: v, label: titleCase(v) }))}
              />
            )}
          </Field>
        </div>
        <div className="grid grid-2">
          <Field label="Price">
            {() => (
              <Input
                inputMode="decimal"
                value={form.price}
                onChange={(e) => setForm({ ...form, price: e.target.value })}
                placeholder="0.00"
              />
            )}
          </Field>
          <Field label="Duration (minutes)">
            {() => (
              <Input
                type="number"
                min="1"
                value={form.estimatedMinutes}
                onChange={(e) => setForm({ ...form, estimatedMinutes: e.target.value })}
              />
            )}
          </Field>
        </div>
        <Field label="Description">
          {() => (
            <Textarea
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
            />
          )}
        </Field>
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={form.requiresCertification}
            onChange={(e) => setForm({ ...form, requiresCertification: e.target.checked })}
          />
          <span>Requires certified technician</span>
        </label>
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={form.isActive}
            onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
          />
          <span>Active</span>
        </label>
      </div>
    </Modal>
  );
}
