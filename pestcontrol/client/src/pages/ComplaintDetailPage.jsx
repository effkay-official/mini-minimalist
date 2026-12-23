import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';

import { useAuth } from '../lib/auth-context.jsx';
import { useApi } from '../lib/hooks.js';
import { activityApi, complaintApi } from '../lib/api-domains.js';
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
  Select,
  Textarea,
} from '../components/ui.jsx';
import { toast } from '../components/toast.jsx';

// Mirrors the server's OWN_TRANSITIONS map. Duplicated on purpose rather than
// fetched: the alternative is showing a button the API will reject, and the list
// has to be readable as a sentence in the source anyway. The server stays
// authoritative - this is presentation, not permission.
const NEXT_STATUSES = {
  OPEN: ['ACKNOWLEDGED', 'INVESTIGATING'],
  ACKNOWLEDGED: ['INVESTIGATING', 'RESOLVED'],
  INVESTIGATING: ['ACTION_PLANNED', 'RESOLVED'],
  ACTION_PLANNED: ['RESOLVED', 'REJECTED'],
  RESOLVED: ['CLOSED'],
  CLOSED: [],
  REJECTED: ['CLOSED'],
};

// Only these responses can carry a follow-up job: the paperwork has to match the
// promise. Enforced by the server too, but a dropdown offering it on a "we sent
// an update" email is a lie the user finds out about after filling in the form.
const JOB_BEARING_TYPES = ['SITE_VISIT', 'RETREAT', 'CORRECTIVE_ACTION'];
const RESPONSE_TYPES = [
  'ACKNOWLEDGEMENT',
  'CLARIFICATION',
  'SITE_VISIT',
  'RETREAT',
  'CORRECTIVE_ACTION',
  'GOODWILL_CREDIT',
  'COMPENSATION',
  'UPDATE',
  'REJECTION',
  'CLOSURE',
];
const CLOSING_STATUSES = ['RESOLVED', 'REJECTED', 'CLOSED'];

export function ComplaintDetailPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const navigate = useNavigate();
  const isOffice = user?.role === 'ADMIN' || user?.role === 'DISPATCHER';

  const complaint = useApi(() => complaintApi.get(id), [id]);
  const sla = useApi(() => complaintApi.sla(id), [id], { skip: !isOffice });

  const [dialog, setDialog] = useState(null);

  const data = complaint.data;
  const isOpen = data ? !CLOSING_STATUSES.includes(data.status) : false;

  async function act(run, successMessage) {
    const result = await run();
    if (result.ok) {
      toast.success(successMessage);
      setDialog(null);
      // The complaint, its SLA and its status trail all move together, so all
      // three are re-read rather than trusting the mutation's own return shape.
      complaint.reload();
      sla.reload();
    } else {
      toast.error(result.error.message);
    }
    return result;
  }

  if (complaint.loading) {
    return (
      <Card>
        <ListStates {...complaint} />
      </Card>
    );
  }

  if (complaint.error) {
    return (
      <>
        <PageHeader title="Complaint" />
        <Alert tone="danger" title="Could not load this complaint">
          {complaint.error.message}
        </Alert>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title={data.reference}
        description={data.subject}
        back="/complaints"
        actions={
          isOffice && (
            <>
              <Button variant="secondary" onClick={() => setDialog('triage')}>
                Triage
              </Button>
              <Button variant="secondary" onClick={() => setDialog('response')}>
                Add response
              </Button>
              {isOpen && data.escalationLevel < 2 && (
                <Button variant="secondary" onClick={() => setDialog('escalate')}>
                  Escalate
                </Button>
              )}
              {isOpen && !data.remedialJob && (
                <Button variant="secondary" onClick={() => setDialog('remedial')}>
                  Free re-visit
                </Button>
              )}
            </>
          )
        }
      />

      <div className="row wrap gap-sm">
        <Badge tone={statusTone(data.status)}>{titleCase(data.status)}</Badge>
        <Badge tone={data.priority === 'CRITICAL' ? 'danger' : 'muted'}>
          {titleCase(data.priority)} priority
        </Badge>
        {data.isRegulatory && <Badge tone="danger">Regulatory</Badge>}
        {data.isEscalated && <Badge tone="warning">Escalated L{data.escalationLevel}</Badge>}
        {isOpen && (
          <div className="row gap-sm">
            {NEXT_STATUSES[data.status]?.map((s) => (
              <Button
                key={s}
                size="sm"
                variant={CLOSING_STATUSES.includes(s) ? 'primary' : 'secondary'}
                onClick={() => setDialog(`status:${s}`)}
              >
                Mark {titleCase(s).toLowerCase()}
              </Button>
            ))}
          </div>
        )}
      </div>

      {isOffice && sla.data && (
        <Card title="Service level">
          <div className="grid grid-2">
            <div className="stack-sm">
              <Detail label="Response due" value={formatDateTime(data.responseDueAt)} />
              <Detail
                label="First response"
                value={
                  data.firstResponseAt ? formatDateTime(data.firstResponseAt) : 'Not yet answered'
                }
              />
              {sla.data.minutesToFirstResponse != null && (
                <Detail
                  label="Took"
                  value={`${sla.data.minutesToFirstResponse} min`}
                  tone={sla.data.responseMet ? 'success' : 'danger'}
                />
              )}
            </div>
            <div className="stack-sm">
              <Detail label="Resolution due" value={formatDateTime(data.resolutionDueAt)} />
              <Detail
                label="Resolved"
                value={data.resolvedAt ? formatDateTime(data.resolvedAt) : 'Not yet resolved'}
              />
              {sla.data.hoursToResolution != null && (
                <Detail
                  label="Took"
                  value={`${sla.data.hoursToResolution} h`}
                  tone={sla.data.resolutionMet ? 'success' : 'danger'}
                />
              )}
            </div>
          </div>
          {/* The two signs are kept separate on purpose. A response that is late
              but a resolution that is early is a desk that answered quickly and
              is still on top of it, and collapsing them into one "breached" badge
              hides that. */}
          {sla.data.responseBreached && (
            <Alert tone="danger" title="Response deadline missed">
              {data.firstResponseAt
                ? 'The first reply went out after the deadline. A late answer stays late.'
                : 'No reply has gone out and the deadline has passed.'}
            </Alert>
          )}
          {sla.data.resolutionBreached && (
            <Alert tone="danger" title="Resolution deadline missed">
              {data.resolvedAt
                ? 'The complaint was resolved after the deadline.'
                : 'Still open past the resolution deadline.'}
            </Alert>
          )}
          {!sla.data.responseBreached && !sla.data.resolutionBreached && isOpen && (
            <Alert tone="success" title="Inside both deadlines" />
          )}
        </Card>
      )}

      <div className="grid grid-2">
        <Card title="The complaint">
          <Detail label="Customer">
            {isOffice ? (
              <Link to={`/customers/${data.customerId}`} className="link">
                {data.customer?.name}
              </Link>
            ) : (
              data.customer?.name
            )}
          </Detail>
          <Detail label="Site">{data.location?.label ?? '—'}</Detail>
          {data.location?.addressLine1 && (
            <Detail label="Address">{data.location.addressLine1}</Detail>
          )}
          <Detail label="Category">{titleCase(data.category)}</Detail>
          <Detail label="Channel">{titleCase(data.channel)}</Detail>
          <Detail label="Origin">{titleCase(data.origin)}</Detail>
          <Detail label="Logged">{formatDateTime(data.createdAt)}</Detail>
          {data.occurredAt && <Detail label="Occurred">{formatDateTime(data.occurredAt)}</Detail>}
          {data.reporterName && <Detail label="Reported by" value={data.reporterName} />}
          {data.locationDetail && <Detail label="On site" value={data.locationDetail} />}
          <Detail label="Owner" value={data.owner?.name ?? 'Unassigned'} />
          <Detail label="Logged by" value={data.createdBy?.name ?? '—'} />
          <p className="pre-wrap">{data.description}</p>
        </Card>

        <Card title="What we are relying on">
          {data.job ? (
            <>
              <Detail label="Visit">
                <Link to={`/jobs/${data.job.id}`} className="link mono">
                  {data.job.reference}
                </Link>
              </Detail>
              <Detail label="Booked for" value={formatDate(data.job.scheduledDate)} />
              <Detail label="Visit status" value={titleCase(data.job.status)} />
              {data.job.serviceActivity && (
                <Detail label="Activity" value={data.job.serviceActivity.name} />
              )}
              {data.job.assignedTechnician && (
                <Detail label="Technician" value={data.job.assignedTechnician.name} />
              )}
            </>
          ) : (
            <p className="muted">
              No visit attached. Complaints without a job behind them are usually about the office
              itself: billing, or a call that was not answered.
            </p>
          )}
          {data.pestType && <Detail label="Pest" value={data.pestType.name} />}
          {data.remedialJob && (
            <Detail label="Free re-visit">
              <Link to={`/jobs/${data.remedialJob.id}`} className="link mono">
                {data.remedialJob.reference}
              </Link>
              {' · '}
              {titleCase(data.remedialJob.status)}
            </Detail>
          )}
          {data.rootCause && (
            <>
              <Detail label="Root cause" value={data.rootCause} />
              <Detail label="Resolution" value={data.resolutionNotes} />
              {data.compensationAmount != null && (
                <Detail label="Compensation" value={formatMoney(data.compensationAmount)} />
              )}
              {data.satisfactionRating != null && (
                <Detail label="Satisfaction" value={`${data.satisfactionRating} / 5`} />
              )}
            </>
          )}
          {data.customerFeedback && <Detail label="Customer said" value={data.customerFeedback} />}
        </Card>
      </div>

      <Card title={`Responses (${data.responses?.length ?? 0})`}>
        {!data.responses?.length ? (
          <p className="muted">Nothing sent yet. The clock is running.</p>
        ) : (
          <ol className="timeline">
            {data.responses.map((r) => (
              <li key={r.id} className="timeline-item">
                <div className="row gap-sm wrap">
                  <Badge tone="info">{titleCase(r.type)}</Badge>
                  <span className="muted small">
                    {r.author?.name} · {titleCase(r.channel)} · {formatDateTime(r.createdAt)}
                  </span>
                  {r.isInternal && <Badge tone="muted">Internal only</Badge>}
                </div>
                {r.message && <p className="pre-wrap">{r.message}</p>}
                {r.actionTaken && (
                  <p className="pre-wrap muted">
                    <strong>Action taken:</strong> {r.actionTaken}
                  </p>
                )}
                {r.chemicalUsed && (
                  <p className="muted">
                    <strong>Chemical:</strong> {r.chemicalUsed}
                  </p>
                )}
                {r.internalNotes && (
                  <p className="pre-wrap internal-note">
                    <strong>Internal:</strong> {r.internalNotes}
                  </p>
                )}
              </li>
            ))}
          </ol>
        )}
      </Card>

      {data.statusHistory?.length > 0 && (
        <Card title="History">
          <ol className="timeline">
            {data.statusHistory.map((h) => (
              <li key={h.id} className="timeline-item">
                <span className="muted small">
                  {formatDateTime(h.createdAt)} · {h.changedBy?.name ?? 'system'}
                </span>
                <div>
                  <Badge tone={statusTone(h.toStatus)}>{titleCase(h.toStatus)}</Badge>
                  {h.note && <span> {h.note}</span>}
                </div>
              </li>
            ))}
          </ol>
        </Card>
      )}

      {dialog?.startsWith('status:') && (
        <StatusDialog
          complaint={data}
          toStatus={dialog.split(':')[1]}
          onClose={() => setDialog(null)}
          onSubmit={async (body) =>
            act(() => complaintApi.setStatus(id, body), 'Complaint updated.')
          }
        />
      )}

      {dialog === 'response' && (
        <ResponseDialog
          onClose={() => setDialog(null)}
          onSubmit={async (body) =>
            act(() => complaintApi.addResponse(id, body), 'Response recorded.')
          }
        />
      )}

      {dialog === 'triage' && (
        <TriageDialog
          complaint={data}
          onClose={() => setDialog(null)}
          onSubmit={async (body) => act(() => complaintApi.triage(id, body), 'Complaint triaged.')}
        />
      )}

      {dialog === 'escalate' && (
        <EscalateDialog
          onClose={() => setDialog(null)}
          onSubmit={async (body) => {
            const result = await act(() => complaintApi.escalate(id, body), 'Escalated.');
            // Escalation can mint a follow-up job, so land on it if it did.
            if (result.ok && result.data?.job) navigate(`/jobs/${result.data.job.id}`);
          }}
        />
      )}

      {dialog === 'remedial' && (
        <RemedialDialog
          complaint={data}
          onClose={() => setDialog(null)}
          onSubmit={async (body) => {
            const result = await act(
              () => complaintApi.createRemedialJob(id, body),
              'Free re-visit booked.',
            );
            if (result.ok && result.data?.job) navigate(`/jobs/${result.data.job.id}`);
          }}
        />
      )}
    </>
  );
}

/**
 * Change status. The closing statuses are the only ones that unlock the
 * compensation field, and the server refuses compensation anywhere else - so the
 * field appears with the status that accepts it rather than failing on submit.
 */
function StatusDialog({ complaint, toStatus, onClose, onSubmit }) {
  const [form, setForm] = useState({
    note: '',
    rootCause: '',
    resolutionNotes: '',
    compensationAmount: '',
  });
  const [pending, setPending] = useState(false);

  const needsResolution = ['RESOLVED', 'REJECTED'].includes(toStatus);

  async function submit() {
    setPending(true);
    await onSubmit({
      toStatus,
      note: form.note.trim() || undefined,
      rootCause: needsResolution ? form.rootCause.trim() || undefined : undefined,
      resolutionNotes: needsResolution ? form.resolutionNotes.trim() || undefined : undefined,
      // Money is sent as a string so the server's Decimal conversion is exact.
      // Compounding float error here is how a goodwill credit becomes a dispute.
      compensationAmount:
        toStatus === 'RESOLVED' && form.compensationAmount.trim()
          ? form.compensationAmount.trim()
          : undefined,
    });
    setPending(false);
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={`Mark ${complaint.reference} as ${titleCase(toStatus).toLowerCase()}`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button loading={pending} onClick={submit}>
            Confirm
          </Button>
        </>
      }
    >
      <div className="stack">
        {toStatus === 'CLOSED' && !complaint.resolvedAt && (
          <Alert tone="warning" title="Closing an unresolved complaint">
            There is no resolution recorded on this complaint. If the customer never got an answer,
            closing it leaves the record disagreeing with what they were told.
          </Alert>
        )}
        <Field label="Note" hint="Why the status is moving. Appears in the history.">
          {(p) => (
            <Textarea
              {...p}
              value={form.note}
              onChange={(e) => setForm({ ...form, note: e.target.value })}
            />
          )}
        </Field>
        {needsResolution && (
          <>
            <Field label="Root cause">
              {(p) => (
                <Textarea
                  {...p}
                  value={form.rootCause}
                  onChange={(e) => setForm({ ...form, rootCause: e.target.value })}
                />
              )}
            </Field>
            <Field label="Resolution">
              {(p) => (
                <Textarea
                  {...p}
                  value={form.resolutionNotes}
                  onChange={(e) => setForm({ ...form, resolutionNotes: e.target.value })}
                />
              )}
            </Field>
          </>
        )}
        {toStatus === 'RESOLVED' && (
          <Field label="Goodwill credit" hint="Credited against the account. Leave blank if none.">
            {(p) => (
              <Input
                {...p}
                inputMode="decimal"
                value={form.compensationAmount}
                onChange={(e) => setForm({ ...form, compensationAmount: e.target.value })}
                placeholder="0.00"
              />
            )}
          </Field>
        )}
      </div>
    </Modal>
  );
}

function ResponseDialog({ onClose, onSubmit }) {
  const [form, setForm] = useState({
    type: 'ACKNOWLEDGEMENT',
    channel: 'EMAIL',
    message: '',
    internalNotes: '',
    actionTaken: '',
    chemicalUsed: '',
  });
  const [pending, setPending] = useState(false);

  // NO_REPLY is the internal-note channel: there is no customer-facing message
  // because nothing was sent to them, so the message becomes optional rather
  // than the form refusing to be saved.
  const needsMessage = form.channel !== 'NO_REPLY';
  const canAttachJob = JOB_BEARING_TYPES.includes(form.type);

  async function submit() {
    setPending(true);
    await onSubmit({
      type: form.type,
      channel: form.channel,
      message: form.message.trim() || undefined,
      internalNotes: form.internalNotes.trim() || undefined,
      actionTaken: form.actionTaken.trim() || undefined,
      chemicalUsed: form.chemicalUsed.trim() || undefined,
    });
    setPending(false);
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Add a response"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            loading={pending}
            disabled={needsMessage && !form.message.trim()}
            onClick={submit}
          >
            Record response
          </Button>
        </>
      }
    >
      <div className="stack">
        <div className="grid grid-2">
          <Field label="Type" required>
            {(p) => (
              <Select
                {...p}
                value={form.type}
                onChange={(e) => setForm({ ...form, type: e.target.value })}
                options={RESPONSE_TYPES.map((t) => ({ value: t, label: titleCase(t) }))}
              />
            )}
          </Field>
          <Field label="Channel" required>
            {(p) => (
              <Select
                {...p}
                value={form.channel}
                onChange={(e) => setForm({ ...form, channel: e.target.value })}
                options={[
                  'PHONE',
                  'SMS',
                  'EMAIL',
                  'WHATSAPP',
                  'IN_PERSON',
                  'PORTAL',
                  'NO_REPLY',
                ].map((c) => ({
                  value: c,
                  label: c === 'NO_REPLY' ? 'No reply (note only)' : titleCase(c),
                }))}
              />
            )}
          </Field>
        </div>
        {!canAttachJob && (
          <Alert tone="info">
            A follow-up job can only be attached to a site visit, retreat or corrective action. Pick
            one of those if this response is promising a visit.
          </Alert>
        )}
        {needsMessage && (
          <Field label="Message to the customer" required>
            {(p) => (
              <Textarea
                {...p}
                rows={5}
                value={form.message}
                onChange={(e) => setForm({ ...form, message: e.target.value })}
              />
            )}
          </Field>
        )}
        <Field label="Action taken" hint="What the office actually did about it.">
          {(p) => (
            <Textarea
              {...p}
              value={form.actionTaken}
              onChange={(e) => setForm({ ...form, actionTaken: e.target.value })}
            />
          )}
        </Field>
        <Field label="Chemical used" hint="If a treatment was involved.">
          {(p) => (
            <Input
              {...p}
              value={form.chemicalUsed}
              onChange={(e) => setForm({ ...form, chemicalUsed: e.target.value })}
            />
          )}
        </Field>
        <Field label="Internal notes" hint="Staff only. Never shown to the customer.">
          {(p) => (
            <Textarea
              {...p}
              value={form.internalNotes}
              onChange={(e) => setForm({ ...form, internalNotes: e.target.value })}
            />
          )}
        </Field>
      </div>
    </Modal>
  );
}

/**
 * Triage. Built field by field and sent only when changed: the schema has no
 * .partial(), so sending an untouched default would overwrite a decision
 * somebody else already made.
 */
function TriageDialog({ complaint, onClose, onSubmit }) {
  const [form, setForm] = useState({
    ownerId: complaint.owner?.id ?? '',
    priority: complaint.priority,
    category: complaint.category,
    locationDetail: complaint.locationDetail ?? '',
  });
  const [pending, setPending] = useState(false);

  const staff = useApi(() => activityApi.listTechnicians({ limit: 100 }), []);

  const dirty = {};
  if (form.ownerId !== (complaint.owner?.id ?? '')) {
    dirty.ownerId = form.ownerId === '' ? null : form.ownerId;
  }
  if (form.priority !== complaint.priority) dirty.priority = form.priority;
  if (form.category !== complaint.category) dirty.category = form.category;
  if (form.locationDetail !== (complaint.locationDetail ?? '')) {
    dirty.locationDetail = form.locationDetail;
  }

  async function submit() {
    setPending(true);
    await onSubmit(dirty);
    setPending(false);
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Triage"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button loading={pending} disabled={Object.keys(dirty).length === 0} onClick={submit}>
            Save
          </Button>
        </>
      }
    >
      <div className="stack">
        <Field label="Owner" hint="Empty puts it back on the unassigned queue.">
          {(p) => (
            <Select
              {...p}
              value={form.ownerId}
              onChange={(e) => setForm({ ...form, ownerId: e.target.value })}
              placeholder="Unassigned"
              options={(staff.data?.items ?? []).map((s) => ({
                value: s.id,
                label: `${s.name} · ${titleCase(s.role)}`,
              }))}
            />
          )}
        </Field>
        <div className="grid grid-2">
          <Field label="Category">
            {(p) => (
              <Select
                {...p}
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value })}
                options={[
                  'SERVICE_QUALITY',
                  'MISSED_VISIT',
                  'DELAYED_VISIT',
                  'POOR_RESULTS',
                  'RECURRENCE',
                  'OVERCHARGING',
                  'PROPERTY_DAMAGE',
                  'SAFETY_CONCERN',
                  'COMMUNICATION',
                  'OTHER',
                ].map((c) => ({ value: c, label: titleCase(c) }))}
              />
            )}
          </Field>
          <Field label="Priority" hint="The only thing that moves the SLA deadlines.">
            {(p) => (
              <Select
                {...p}
                value={form.priority}
                onChange={(e) => setForm({ ...form, priority: e.target.value })}
                options={['LOW', 'NORMAL', 'HIGH', 'CRITICAL'].map((p2) => ({
                  value: p2,
                  label: titleCase(p2),
                }))}
              />
            )}
          </Field>
        </div>
        <Field label="Where on site">
          {(p) => (
            <Input
              {...p}
              value={form.locationDetail}
              onChange={(e) => setForm({ ...form, locationDetail: e.target.value })}
            />
          )}
        </Field>
      </div>
    </Modal>
  );
}

/** Escalation always leaves a written reason, so the form cannot be submitted blank. */
function EscalateDialog({ onClose, onSubmit }) {
  const [form, setForm] = useState({ reason: '', bumpPriorityTo: '' });
  const [pending, setPending] = useState(false);

  async function submit() {
    setPending(true);
    await onSubmit({
      reason: form.reason.trim(),
      bumpPriorityTo: form.bumpPriorityTo || undefined,
    });
    setPending(false);
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Escalate complaint"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button loading={pending} disabled={!form.reason.trim()} onClick={submit}>
            Escalate
          </Button>
        </>
      }
    >
      <div className="stack">
        <Alert tone="warning">
          A complaint raised a level is a decision somebody has to be able to explain to the
          customer and to a regulator. The reason is required.
        </Alert>
        <Field label="Reason" required>
          {(p) => (
            <Textarea
              {...p}
              rows={4}
              value={form.reason}
              onChange={(e) => setForm({ ...form, reason: e.target.value })}
            />
          )}
        </Field>
        <Field
          label="Raise priority to"
          hint="Optional. Leaving it alone keeps the current priority."
        >
          {(p) => (
            <Select
              {...p}
              value={form.bumpPriorityTo}
              onChange={(e) => setForm({ ...form, bumpPriorityTo: e.target.value })}
              placeholder="Leave as it is"
              options={['HIGH', 'CRITICAL'].map((v) => ({ value: v, label: titleCase(v) }))}
            />
          )}
        </Field>
      </div>
    </Modal>
  );
}

/** The free re-visit: a real job, its own reference, zero charge, one per complaint. */
function RemedialDialog({ complaint, onClose, onSubmit }) {
  const activities = useApi(() => activityApi.list({ limit: 100, isActive: true }), []);
  const [form, setForm] = useState({
    serviceActivityId: '',
    scheduledDate: '',
    technicianId: '',
    instructions: '',
  });
  const [pending, setPending] = useState(false);

  const selected = activities.data?.items?.find((a) => a.id === form.serviceActivityId);
  const qualified = useApi(
    () => activityApi.listTechnicians({ activityId: form.serviceActivityId, limit: 100 }),
    [form.serviceActivityId],
    { skip: !form.serviceActivityId },
  );

  async function submit() {
    setPending(true);
    await onSubmit({
      serviceActivityId: form.serviceActivityId,
      scheduledDate: new Date(`${form.scheduledDate}T09:00`).toISOString(),
      technicianId: form.technicianId || undefined,
      instructions:
        form.instructions.trim() ||
        `Free re-visit for complaint ${complaint.reference}. No charge.`,
    });
    setPending(false);
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Book a free re-visit"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            loading={pending}
            disabled={!form.serviceActivityId || !form.scheduledDate}
            onClick={submit}
          >
            Book re-visit
          </Button>
        </>
      }
    >
      <div className="stack">
        <Alert tone="info">
          This creates a real job with its own reference, its own technician and a zero charge. It
          can only be done once per complaint.
        </Alert>
        <Field label="Activity" required>
          {(p) => (
            <Select
              {...p}
              value={form.serviceActivityId}
              onChange={(e) =>
                setForm({ ...form, serviceActivityId: e.target.value, technicianId: '' })
              }
              placeholder={activities.loading ? 'Loading activities...' : 'Select an activity'}
              options={(activities.data?.items ?? []).map((a) => ({ value: a.id, label: a.name }))}
            />
          )}
        </Field>
        <Field label="Date" required>
          {(p) => (
            <Input
              {...p}
              type="date"
              min={formatDate(new Date())}
              value={form.scheduledDate}
              onChange={(e) => setForm({ ...form, scheduledDate: e.target.value })}
            />
          )}
        </Field>
        <Field
          label="Technician"
          hint={
            selected?.requiresCertification
              ? 'Only technicians with a current qualification for this activity are listed.'
              : 'Optional. Leave empty to put it on the unassigned board.'
          }
        >
          {(p) => (
            <Select
              {...p}
              value={form.technicianId}
              onChange={(e) => setForm({ ...form, technicianId: e.target.value })}
              placeholder="Unassigned"
              disabled={!form.serviceActivityId || qualified.loading}
              options={(qualified.data?.items ?? []).map((t) => ({ value: t.id, label: t.name }))}
            />
          )}
        </Field>
        <Field label="Instructions">
          {(p) => (
            <Textarea
              {...p}
              value={form.instructions}
              onChange={(e) => setForm({ ...form, instructions: e.target.value })}
              placeholder={`Free re-visit for complaint ${complaint.reference}. No charge.`}
            />
          )}
        </Field>
      </div>
    </Modal>
  );
}
