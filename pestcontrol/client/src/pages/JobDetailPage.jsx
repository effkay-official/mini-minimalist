import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useAuth } from '../lib/auth-context.jsx';
import { useApi, useMutation, errorMessage } from '../lib/hooks.js';
import { activityApi, jobApi, pestTypeApi } from '../lib/api-domains.js';
import { ROLES } from '../navigation.js';
import { formatDate, formatDateTime, formatMoney, toDateInput } from '../lib/format.js';
import {
  CLOSED_STATUSES,
  PEST_EDITABLE_STATUSES,
  STATUS_ACTION_LABEL,
  nextStatuses,
  primaryFieldAction,
} from '../lib/jobFlow.js';
import { useToast } from '../components/toast.jsx';
import {
  Alert,
  Badge,
  Button,
  Card,
  Field,
  Input,
  Loading,
  Modal,
  Select,
  StatusBadge,
  Textarea,
} from '../components/ui.jsx';

const PRIORITY_TONE = { LOW: 'muted', NORMAL: 'neutral', HIGH: 'warning', URGENT: 'danger' };

export function JobDetailPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const toast = useToast();

  const job = useApi(() => jobApi.get(id), [id]);
  const [dialog, setDialog] = useState(null); // 'assign' | 'reschedule' | 'cancel' | 'report' | 'pests' | 'status'
  // Which status button is mid-flight, so only that one shows a spinner.
  const [pendingStatus, setPendingStatus] = useState(null);

  const isOffice = user?.role === ROLES.ADMIN || user?.role === ROLES.DISPATCHER;
  const isTechnician = user?.role === ROLES.TECHNICIAN;

  const setStatus = useMutation((status, note) => jobApi.setStatus(id, { status, note }));

  if (job.loading) return <Loading label="Loading jobâ€¦" />;
  if (job.error) {
    return (
      <Alert tone="danger" title="Could not load this job.">
        {errorMessage(job.error)}
      </Alert>
    );
  }

  const data = job.data;
  if (!data) return null;

  const nextStates = nextStatuses(data.status);
  const closed = CLOSED_STATUSES.includes(data.status);
  const fieldActions = isTechnician
    ? nextStates.filter((status) =>
        ['EN_ROUTE', 'IN_PROGRESS', 'COMPLETED', 'NO_SHOW'].includes(status),
      )
    : [];
  const primary = primaryFieldAction(data.status);

  async function changeStatus(status) {
    setPendingStatus(status);
    const result = await setStatus.run(status);
    setPendingStatus(null);
    if (result.ok) {
      toast.success(`Job marked ${status.replace(/_/g, ' ').toLowerCase()}.`);
      job.reload();
    } else {
      toast.error(result.error.message);
    }
  }

  return (
    <>
      <PageHeaderWithBack job={data} />

      <div className="row">
        <StatusBadge status={data.status} />
        <Badge tone={PRIORITY_TONE[data.priority] ?? 'neutral'}>{data.priority}</Badge>
        <Badge tone="muted">{data.source}</Badge>
        {data.remedialComplaint && <Badge tone="warning">Remedial visit</Badge>}
      </div>

      {/* Action bar. Technicians get the field states; the office gets dispatch,
          reschedule and cancel. Everything here is also checked server-side. */}
      <div className="row">
        {fieldActions.map((status) => (
          <Button
            key={status}
            variant={status === primary ? 'primary' : 'default'}
            loading={pendingStatus === status}
            onClick={() => changeStatus(status)}
          >
            {STATUS_ACTION_LABEL[status] ?? status}
          </Button>
        ))}

        {isOffice && !closed && (
          <>
            <Button onClick={() => setDialog('assign')}>
              {data.assignedTechnicianId ? 'Reassign' : 'Assign technician'}
            </Button>
            <Button onClick={() => setDialog('status')}>Change status</Button>
            <Button onClick={() => setDialog('reschedule')}>Reschedule</Button>
            <Button onClick={() => setDialog('pests')}>Edit pests</Button>
          </>
        )}
        {isOffice && !closed && (
          <Button variant="danger" onClick={() => setDialog('cancel')}>
            Cancel visit
          </Button>
        )}
        {isTechnician && !data.serviceReport && PEST_EDITABLE_STATUSES.includes(data.status) && (
          <Button variant="primary" onClick={() => setDialog('report')}>
            File service report
          </Button>
        )}
        {data.assignedTechnicianId && !closed && isOffice && (
          <Button onClick={() => setDialog('unassign')}>Unassign</Button>
        )}
      </div>

      <div className="row" style={{ alignItems: 'flex-start', gap: 'var(--s-5)' }}>
        <Card title="Visit" className="grow">
          <dl className="detail-grid">
            <Detail label="Customer" value={data.customer?.name} sub={data.customer?.code} />
            <Detail
              label="Service"
              value={data.serviceActivity?.name}
              sub={data.serviceActivity?.code}
            />
            <Detail label="Scheduled" value={formatDate(data.scheduledDate)} />
            <Detail
              label="Arrival window"
              value={
                data.windowStart
                  ? `${formatDateTime(data.windowStart)} â€“ ${formatDateTime(data.windowEnd)}`
                  : null
              }
            />
            <Detail
              label="Technician"
              value={data.assignedTechnician?.name ?? 'Unassigned'}
              sub={data.assignedTechnician?.phone}
            />
            <Detail label="Charge" value={formatMoney(data.chargeAmount)} />
            <Detail label="Started" value={formatDateTime(data.startedAt)} />
            <Detail label="Completed" value={formatDateTime(data.completedAt)} />
            <Detail
              label="Duration"
              value={data.durationMinutes ? `${data.durationMinutes} min` : null}
            />
            <Detail label="Contract" value={data.contract?.name} sub={data.contract?.code} />
          </dl>

          {data.location?.accessNotes && (
            <div className="stack tight" style={{ marginTop: 'var(--s-4)' }}>
              <Alert tone="warning" title="Site access notes">
                {data.location.accessNotes}
              </Alert>
            </div>
          )}

          {data.instructions && (
            <div className="stack tight" style={{ marginTop: 'var(--s-4)' }}>
              <span className="stat-label">Dispatch instructions</span>
              <p>{data.instructions}</p>
            </div>
          )}

          {data.cancellationReason && (
            <div className="stack tight" style={{ marginTop: 'var(--s-4)' }}>
              <Alert tone="danger" title="Cancelled">
                {data.cancellationReason}
              </Alert>
            </div>
          )}
        </Card>

        <Card title="Site" className="grow">
          <dl className="detail-grid">
            <Detail label="Label" value={data.location?.label} />
            <Detail label="Address" value={data.location?.addressLine1} />
            <Detail label="City" value={data.location?.city} />
            <Detail
              label="Customer record"
              value={<Link to={`/customers/${data.customerId}`}>Open customer</Link>}
            />
          </dl>

          {data.serviceActivity?.requiresCertification && (
            <div style={{ marginTop: 'var(--s-4)' }}>
              <Alert tone="info">
                This service requires a certified operator. The dispatcher was warned if no
                qualified technician was available.
              </Alert>
            </div>
          )}
        </Card>
      </div>

      {(data.pestTypes?.length > 0 || data.serviceReport) && (
        <div className="row" style={{ alignItems: 'flex-start', gap: 'var(--s-5)' }}>
          <Card title="Pests recorded" className="grow">
            {data.pestTypes.length === 0 ? (
              <p className="muted">None recorded.</p>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Pest</th>
                      <th>Severity</th>
                      <th>Status</th>
                      <th>Notes</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.pestTypes.map((entry) => (
                      <tr key={entry.pestTypeId}>
                        <td className="cell-primary">{entry.pestType?.name}</td>
                        <td>
                          <Badge
                            tone={
                              {
                                LOW: 'muted',
                                MEDIUM: 'neutral',
                                HIGH: 'warning',
                                CRITICAL: 'danger',
                              }[entry.severity] ?? 'neutral'
                            }
                          >
                            {entry.severity}
                          </Badge>
                        </td>
                        <td>
                          {entry.isClear ? <Badge tone="success">Not present</Badge> : 'Present'}
                        </td>
                        <td>{entry.notes ?? 'â€”'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          {data.serviceReport && (
            <Card title="Service report" className="grow">
              <dl className="detail-grid">
                <Detail label="Technician" value={data.serviceReport.technician?.name} />
                <Detail label="Filed" value={formatDateTime(data.serviceReport.createdAt)} />
              </dl>
              <div className="stack tight" style={{ marginTop: 'var(--s-4)' }}>
                <span className="stat-label">Summary</span>
                <p>{data.serviceReport.summary}</p>
                {data.serviceReport.workPerformed && (
                  <>
                    <span className="stat-label">Work performed</span>
                    <p>{data.serviceReport.workPerformed}</p>
                  </>
                )}
                {Array.isArray(data.serviceReport.chemicalsUsed) &&
                  data.serviceReport.chemicalsUsed.length > 0 && (
                    <>
                      <span className="stat-label">Chemicals used</span>
                      <ul>
                        {data.serviceReport.chemicalsUsed.map((chemical) => (
                          <li key={chemical.name}>
                            {chemical.name}
                            {chemical.activeIngredient ? ` (${chemical.activeIngredient})` : ''}
                            {chemical.quantity
                              ? ` â€” ${chemical.quantity} ${chemical.unit ?? ''}`
                              : ''}
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                {data.serviceReport.safetyNotes && (
                  <Alert tone="warning" title="Safety notes">
                    {data.serviceReport.safetyNotes}
                  </Alert>
                )}
                {data.serviceReport.followUpRequired && (
                  <Alert tone="info" title="Follow-up required">
                    {data.serviceReport.followUpInDays
                      ? `Within ${data.serviceReport.followUpInDays} days.`
                      : 'Flagged by the technician.'}
                  </Alert>
                )}
                {data.serviceReport.clientSignedBy && (
                  <Detail label="Signed by" value={data.serviceReport.clientSignedBy} />
                )}
              </div>
            </Card>
          )}
        </div>
      )}

      {data.complaints?.length > 0 && (
        <Card title="Complaints raised against this visit" bodyClass="flush">
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Reference</th>
                  <th>Category</th>
                  <th>Priority</th>
                  <th>Logged</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {data.complaints.map((complaint) => (
                  <tr key={complaint.id} className="clickable">
                    <td>
                      <Link to={`/complaints/${complaint.id}`} className="cell-primary">
                        {complaint.reference}
                      </Link>
                    </td>
                    <td>{complaint.category}</td>
                    <td>{complaint.priority}</td>
                    <td className="nowrap">{formatDate(complaint.createdAt)}</td>
                    <td>
                      <StatusBadge status={complaint.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {(data.followUps?.length > 0 || data.followUpOf) && (
        <Card title="Follow-up chain">
          <div className="stack tight">
            {data.followUpOf && (
              <p className="muted">
                Follows up{' '}
                <Link to={`/jobs/${data.followUpOf.id}`}>{data.followUpOf.reference}</Link> (
                {formatDate(data.followUpOf.scheduledDate)}).
              </p>
            )}
            {data.followUps.map((followUp) => (
              <p key={followUp.id} className="muted">
                Followed up by <Link to={`/jobs/${followUp.id}`}>{followUp.reference}</Link> (
                {formatDate(followUp.scheduledDate)}) â€” <StatusBadge status={followUp.status} />
              </p>
            ))}
          </div>
        </Card>
      )}

      {data.invoice && (
        <Card title="Billing">
          <p>
            Billed on{' '}
            <Link to={`/invoices/${data.invoice.id}`} className="strong">
              {data.invoice.number}
            </Link>{' '}
            â€” <StatusBadge status={data.invoice.status} /> for {formatMoney(data.invoice.total)}.
          </p>
        </Card>
      )}

      {dialog && (
        <JobDialog
          kind={dialog}
          job={data}
          onClose={() => setDialog(null)}
          onDone={(message) => {
            setDialog(null);
            toast.success(message);
            job.reload();
          }}
        />
      )}
    </>
  );
}

function PageHeaderWithBack({ job }) {
  return (
    <div className="page-head">
      <div className="page-head-text">
        <Link to="/jobs" className="muted" style={{ fontSize: 'var(--fs-sm)' }}>
          â† Jobs
        </Link>
        <h1>{job.reference}</h1>
        <p>
          {job.customer?.name} Â· {job.serviceActivity?.name} Â· {job.location?.label}
        </p>
      </div>
    </div>
  );
}

function Detail({ label, value, sub }) {
  return (
    <div className="detail">
      <dt>{label}</dt>
      <dd>
        {value ?? 'â€”'}
        {sub && <div className="cell-sub">{sub}</div>}
      </dd>
    </div>
  );
}

/**
 * Office and field dialogs for a job. One component rather than four because they
 * all share the same shape: a small form, one mutation, one toast.
 */

function JobDialog({ kind, job, onClose, onDone }) {
  const [form, setForm] = useState({
    technicianId: job.assignedTechnicianId ?? '',
    reason: '',
    note: '',
    status: nextStatuses(job.status)[0] ?? '',
    chargeable: false,
    scheduledDate: toDateInput(job.scheduledDate),
    windowStart: '',
    windowEnd: '',
    workPerformed: '',
    safetyNotes: '',
    followUpRequired: false,
    followUpInDays: '',
    clientSignedBy: '',
  });
  const [pests, setPests] = useState(
    (job.pestTypes ?? []).map((e) => ({
      pestTypeId: e.pestTypeId,
      severity: e.severity ?? 'MEDIUM',
      isClear: !!e.isClear,
      notes: e.notes ?? '',
    })),
  );
  const [error, setError] = useState(null);
  const [pending, setPending] = useState(false);

  const techParams = job.serviceActivityId
    ? { activityId: job.serviceActivityId, limit: 100 }
    : { limit: 100 };
  const technicians = useApi(
    () => activityApi.listTechnicians(techParams),
    [job.serviceActivityId],
    { skip: kind !== 'assign' },
  );
  const pestOptions = useApi(() => pestTypeApi.list({ limit: 100 }), [], {
    skip: kind !== 'pests',
  });

  const titles = {
    assign: job.assignedTechnicianId ? 'Reassign technician' : 'Assign technician',
    unassign: 'Release technician',
    reschedule: 'Reschedule visit',
    cancel: 'Cancel visit',
    report: 'Service report',
    pests: 'Pests found',
    status: 'Change status',
  };

  async function submit() {
    setError(null);
    setPending(true);
    try {
      if (kind === 'assign') {
        await jobApi.assign(job.id, {
          technicianId: form.technicianId,
          ...(form.reason.trim() ? { reason: form.reason.trim() } : {}),
        });
        onDone('Technician assigned.');
      } else if (kind === 'unassign') {
        await jobApi.unassign(job.id, form.reason.trim() ? { reason: form.reason.trim() } : {});
        onDone('Technician released.');
      } else if (kind === 'reschedule') {
        await jobApi.reschedule(job.id, {
          scheduledDate: new Date(form.scheduledDate).toISOString(),
          reason: form.reason.trim(),
          ...(form.windowStart ? { windowStart: new Date(form.windowStart).toISOString() } : {}),
          ...(form.windowEnd ? { windowEnd: new Date(form.windowEnd).toISOString() } : {}),
        });
        onDone('Visit rescheduled.');
      } else if (kind === 'cancel') {
        await jobApi.cancel(job.id, { reason: form.reason.trim(), chargeable: form.chargeable });
        onDone('Visit cancelled.');
      } else if (kind === 'status') {
        await jobApi.setStatus(job.id, {
          status: form.status,
          note: form.note.trim() || undefined,
        });
        onDone(`Job marked ${form.status.replace(/_/g, ' ').toLowerCase()}.`);
      } else if (kind === 'pests') {
        const cleaned = pests
          .filter((p) => p.pestTypeId)
          .map((p) => ({
            pestTypeId: p.pestTypeId,
            severity: p.severity,
            isClear: p.isClear,
            notes: p.notes.trim() || undefined,
          }));
        await jobApi.setPests(job.id, { pests: cleaned });
        onDone('Pest list saved.');
      } else if (kind === 'report') {
        const payload = {
          summary: form.note.trim(),
          workPerformed: form.workPerformed.trim() || undefined,
          safetyNotes: form.safetyNotes.trim() || undefined,
          followUpRequired: form.followUpRequired,
          ...(form.followUpRequired && form.followUpInDays
            ? { followUpInDays: Number(form.followUpInDays) }
            : {}),
          clientSignedBy: form.clientSignedBy.trim() || undefined,
        };
        await jobApi.report(job.id, payload);
        onDone('Service report filed.');
      }
    } catch (caught) {
      setError(caught);
    } finally {
      setPending(false);
    }
  }

  function updatePest(i, patch) {
    setPests((prev) => prev.map((p, idx) => (idx === i ? { ...p, ...patch } : p)));
  }
  function addPest() {
    setPests((prev) => [
      ...prev,
      { pestTypeId: '', severity: 'MEDIUM', isClear: false, notes: '' },
    ]);
  }
  function removePest(i) {
    setPests((prev) => prev.filter((_, idx) => idx !== i));
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={titles[kind] ?? 'Job'}
      footer={
        <>
          <Button onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button
            variant={kind === 'cancel' ? 'danger' : 'primary'}
            loading={pending}
            onClick={submit}
          >
            Confirm
          </Button>
        </>
      }
    >
      {error && (
        <Alert tone="danger" title="Could not complete that.">
          {error.message}
        </Alert>
      )}

      {kind === 'assign' && (
        <>
          <Field label="Technician" required>
            {(props) => (
              <Select
                {...props}
                placeholder={technicians.loading ? 'Loading...' : 'Select a technician'}
                options={(technicians.data?.items ?? []).map((t) => ({
                  value: t.id,
                  label: t.name,
                }))}
                value={form.technicianId}
                onChange={(e) => setForm({ ...form, technicianId: e.target.value })}
              />
            )}
          </Field>
          {job.serviceActivity?.requiresCertification && (
            <Alert tone="info">
              This activity requires certification. The list shows qualified technicians.
            </Alert>
          )}
          <Field
            label="Reason"
            hint="Recorded on the assignment history. Useful for a mid-day handover."
          >
            {(props) => (
              <Textarea
                {...props}
                value={form.reason}
                onChange={(e) => setForm({ ...form, reason: e.target.value })}
                rows={2}
              />
            )}
          </Field>
        </>
      )}

      {kind === 'status' && (
        <>
          <Field label="New status" required>
            {(props) => (
              <Select
                {...props}
                value={form.status}
                onChange={(e) => setForm({ ...form, status: e.target.value })}
                options={nextStatuses(job.status).map((s) => ({
                  value: s,
                  label: STATUS_ACTION_LABEL[s] ?? s.replace(/_/g, ' '),
                }))}
              />
            )}
          </Field>
          <Field label="Note">
            {(props) => (
              <Textarea
                {...props}
                value={form.note}
                onChange={(e) => setForm({ ...form, note: e.target.value })}
                rows={2}
              />
            )}
          </Field>
        </>
      )}

      {kind === 'unassign' && (
        <Field label="Reason" hint="Why is the technician being taken off this visit?">
          {(props) => (
            <Textarea
              {...props}
              value={form.reason}
              onChange={(e) => setForm({ ...form, reason: e.target.value })}
              rows={3}
            />
          )}
        </Field>
      )}

      {kind === 'reschedule' && (
        <>
          <Field label="New date" required>
            {(props) => (
              <Input
                {...props}
                type="date"
                value={form.scheduledDate}
                onChange={(e) => setForm({ ...form, scheduledDate: e.target.value })}
              />
            )}
          </Field>
          <div className="grid grid-2">
            <Field label="Window start">
              {(props) => (
                <Input
                  {...props}
                  type="datetime-local"
                  value={form.windowStart}
                  onChange={(e) => setForm({ ...form, windowStart: e.target.value })}
                />
              )}
            </Field>
            <Field label="Window end">
              {(props) => (
                <Input
                  {...props}
                  type="datetime-local"
                  value={form.windowEnd}
                  onChange={(e) => setForm({ ...form, windowEnd: e.target.value })}
                />
              )}
            </Field>
          </div>
          <Field label="Reason" required>
            {(props) => (
              <Textarea
                {...props}
                required
                value={form.reason}
                onChange={(e) => setForm({ ...form, reason: e.target.value })}
                rows={2}
              />
            )}
          </Field>
        </>
      )}

      {kind === 'cancel' && (
        <>
          <Field label="Reason" required>
            {(props) => (
              <Textarea
                {...props}
                required
                value={form.reason}
                onChange={(e) => setForm({ ...form, reason: e.target.value })}
                rows={3}
              />
            )}
          </Field>
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={form.chargeable}
              onChange={(e) => setForm({ ...form, chargeable: e.target.checked })}
            />
            <span>Charge for this cancelled visit</span>
          </label>
        </>
      )}

      {kind === 'report' && (
        <div className="stack">
          <Field
            label="Summary"
            required
            hint="What was found and what was done. The customer may see this."
          >
            {(props) => (
              <Textarea
                {...props}
                required
                value={form.note}
                onChange={(e) => setForm({ ...form, note: e.target.value })}
                rows={4}
              />
            )}
          </Field>
          <Field label="Work performed">
            {(props) => (
              <Textarea
                {...props}
                value={form.workPerformed}
                onChange={(e) => setForm({ ...form, workPerformed: e.target.value })}
                rows={3}
              />
            )}
          </Field>
          <Field label="Safety notes">
            {(props) => (
              <Textarea
                {...props}
                value={form.safetyNotes}
                onChange={(e) => setForm({ ...form, safetyNotes: e.target.value })}
                rows={2}
              />
            )}
          </Field>
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={form.followUpRequired}
              onChange={(e) => setForm({ ...form, followUpRequired: e.target.checked })}
            />
            <span>Follow-up required</span>
          </label>
          {form.followUpRequired && (
            <Field label="Follow up in days">
              {(props) => (
                <Input
                  {...props}
                  type="number"
                  min="1"
                  max="365"
                  value={form.followUpInDays}
                  onChange={(e) => setForm({ ...form, followUpInDays: e.target.value })}
                />
              )}
            </Field>
          )}
          <Field label="Client signed by">
            {(props) => (
              <Input
                {...props}
                value={form.clientSignedBy}
                onChange={(e) => setForm({ ...form, clientSignedBy: e.target.value })}
              />
            )}
          </Field>
        </div>
      )}

      {kind === 'pests' && (
        <div className="stack">
          <p className="muted small">
            Record what was found on site. This is the inspection record, not the catalogue.
          </p>
          {pests.map((p, i) => (
            <div key={i} className="card" style={{ padding: 'var(--s-3)' }}>
              <div className="grid grid-2">
                <Field label="Pest type" required>
                  {(props) => (
                    <Select
                      {...props}
                      value={p.pestTypeId}
                      onChange={(e) => updatePest(i, { pestTypeId: e.target.value })}
                      placeholder={pestOptions.loading ? 'Loading...' : 'Select pest'}
                      options={(pestOptions.data?.items ?? []).map((x) => ({
                        value: x.id,
                        label: x.name,
                      }))}
                    />
                  )}
                </Field>
                <Field label="Severity">
                  {(props) => (
                    <Select
                      {...props}
                      value={p.severity}
                      onChange={(e) => updatePest(i, { severity: e.target.value })}
                      options={['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].map((v) => ({
                        value: v,
                        label: v,
                      }))}
                    />
                  )}
                </Field>
              </div>
              <Field label="Notes">
                {(props) => (
                  <Input
                    {...props}
                    value={p.notes}
                    onChange={(e) => updatePest(i, { notes: e.target.value })}
                  />
                )}
              </Field>
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={p.isClear}
                  onChange={(e) => updatePest(i, { isClear: e.target.checked })}
                />
                <span>No sign / clear</span>
              </label>
              <Button size="sm" variant="ghost" onClick={() => removePest(i)}>
                Remove
              </Button>
            </div>
          ))}
          <Button size="sm" variant="secondary" onClick={addPest}>
            Add pest
          </Button>
          {pests.length === 0 && (
            <Alert tone="warning">At least one pest entry is required by the API.</Alert>
          )}
        </div>
      )}
    </Modal>
  );
}
