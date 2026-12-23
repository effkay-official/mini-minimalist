import { useState } from 'react';
import { useApi, useMutation } from '../lib/hooks.js';
import { pestTypeApi } from '../lib/api-domains.js';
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

const SEVERITIES = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];

export function PestsPage() {
  const list = useApi(() => pestTypeApi.list({ limit: 100 }), []);
  const [dialog, setDialog] = useState(null);
  const items = list.data?.items ?? [];

  return (
    <>
      <PageHeader
        title="Pest catalogue"
        description="Pest types used across jobs, complaints and reports."
        actions={<Button onClick={() => setDialog({})}>Add pest type</Button>}
      />
      <Card>
        <ListStates
          loading={list.loading}
          error={list.error}
          isEmpty={items.length === 0}
          onRetry={list.reload}
          empty={<p className="muted">No pest types yet.</p>}
        >
          <Table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Category</th>
                <th>Default severity</th>
                <th>Active</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {items.map((p) => (
                <tr key={p.id}>
                  <td>
                    <strong>{p.name}</strong>
                    {p.scientificName && <div className="muted small">{p.scientificName}</div>}
                  </td>
                  <td>{titleCase(p.category ?? '—')}</td>
                  <td>
                    <Badge
                      tone={
                        p.defaultSeverity === 'CRITICAL' || p.defaultSeverity === 'HIGH'
                          ? 'danger'
                          : 'muted'
                      }
                    >
                      {titleCase(p.defaultSeverity)}
                    </Badge>
                  </td>
                  <td>
                    {p.isActive ? (
                      <Badge tone="success">Active</Badge>
                    ) : (
                      <Badge tone="muted">Inactive</Badge>
                    )}
                  </td>
                  <td>
                    <Button size="sm" variant="secondary" onClick={() => setDialog(p)}>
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
        <PestDialog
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

function PestDialog({ initial, onClose, onSaved }) {
  const [form, setForm] = useState({
    name: initial?.name ?? '',
    scientificName: initial?.scientificName ?? '',
    category: initial?.category ?? 'INSECT',
    defaultSeverity: initial?.defaultSeverity ?? 'MEDIUM',
    description: initial?.description ?? '',
    isActive: initial?.isActive ?? true,
  });
  const save = useMutation((body) =>
    initial ? pestTypeApi.update(initial.id, body) : pestTypeApi.create(body),
  );
  async function submit() {
    const body = {
      name: form.name.trim(),
      scientificName: form.scientificName.trim() || undefined,
      category: form.category,
      defaultSeverity: form.defaultSeverity,
      description: form.description.trim() || undefined,
      isActive: form.isActive,
    };
    const r = await save.run(body);
    if (!r.ok) {
      toast.error(r.error.message);
      return;
    }
    toast.success(initial ? 'Pest type updated.' : 'Pest type created.');
    onSaved();
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={initial ? 'Edit pest type' : 'Add pest type'}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button loading={save.pending} disabled={!form.name.trim()} onClick={submit}>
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
        <Field label="Scientific name">
          {() => (
            <Input
              value={form.scientificName}
              onChange={(e) => setForm({ ...form, scientificName: e.target.value })}
            />
          )}
        </Field>
        <div className="grid grid-2">
          <Field label="Category">
            {() => (
              <Select
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value })}
                options={['INSECT', 'RODENT', 'BIRD', 'TERMITE', 'OTHER'].map((v) => ({
                  value: v,
                  label: titleCase(v),
                }))}
              />
            )}
          </Field>
          <Field label="Default severity">
            {() => (
              <Select
                value={form.defaultSeverity}
                onChange={(e) => setForm({ ...form, defaultSeverity: e.target.value })}
                options={SEVERITIES.map((v) => ({ value: v, label: titleCase(v) }))}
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
            checked={form.isActive}
            onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
          />
          <span>Active</span>
        </label>
      </div>
    </Modal>
  );
}
