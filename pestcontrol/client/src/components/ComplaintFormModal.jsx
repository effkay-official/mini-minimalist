import { useState } from 'react';

import { useAuth } from '../lib/auth-context.jsx';
import { useApi, useMutation } from '../lib/hooks.js';
import { complaintApi, customerApi, locationApi, pestTypeApi } from '../lib/api-domains.js';
import { toDateTimeInput } from '../lib/format.js';
import { Button, Field, Input, Modal, Select, Textarea } from './ui.jsx';
import { toast } from './toast.jsx';

// The only categories a regulator can act on, per the server schema: a complaint
// raised with a regulator behind it is a safety incident or property damage, and
// the server refuses anything else. Offered first because they are the ones that
// must not be mis-categorised.
const CATEGORIES = [
  'SAFETY_CONCERN',
  'PROPERTY_DAMAGE',
  'SERVICE_QUALITY',
  'MISSED_VISIT',
  'DELAYED_VISIT',
  'POOR_RESULTS',
  'RECURRENCE',
  'OVERCHARGING',
  'COMMUNICATION',
  'OTHER',
];

const PRIORITIES = ['LOW', 'NORMAL', 'HIGH', 'CRITICAL'];

const emptyForm = {
  customerId: '',
  locationId: '',
  jobId: '',
  pestTypeId: '',
  category: '',
  channel: 'PHONE',
  priority: 'NORMAL',
  subject: '',
  description: '',
  locationDetail: '',
  occurredAt: '',
  reporterName: '',
  reporterPhone: '',
  reporterEmail: '',
  isRegulatory: false,
  origin: 'PORTAL',
};

/**
 * Log a complaint.
 *
 * Two things about the form are not obvious from the fields:
 *
 * 1. A portal customer never picks a customer. The server resolves it from the
 *    session and ignores any customerId in the body, so for CUSTOMER the select
 *    is replaced by their own sites and the field is not sent at all.
 *
 * 2. Ticking "regulatory" is a commitment, not a label. The server refuses a
 *    regulatory complaint that is not SAFETY_CONCERN/PROPERTY_DAMAGE at HIGH or
 *    CRITICAL, so the form forces those four fields to line up instead of
 *    letting the person discover it as a 422 after they have written the whole
 *    thing. The trade is deliberate: the office loses a little freedom at the
 *    moment of logging in exchange for the record agreeing with what the customer
 *    was told.
 *
 * Mounted only while open, so form state IS initial state.
 */
export function ComplaintFormModal({ onClose, onCreated }) {
  const { user } = useAuth();
  const isCustomer = user?.role === 'CUSTOMER';

  const customers = useApi(() => customerApi.list({ limit: 100 }), [], { skip: isCustomer });
  const pests = useApi(() => pestTypeApi.list({ limit: 100 }), []);

  const [form, setForm] = useState(emptyForm);
  const [fieldError, setFieldError] = useState({});

  // Customers only see their own sites (server scopes by session). Office picks a
  // customer first, then sees that customer's sites.
  const locations = useApi(
    () =>
      locationApi.list(isCustomer ? { limit: 100 } : { customerId: form.customerId, limit: 100 }),
    [form.customerId, isCustomer],
    { skip: !isCustomer && !form.customerId },
  );

  const create = useMutation((body) => complaintApi.create(body));

  const set = (key) => (value) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    // Clear the error the moment the field is touched, otherwise a rejected
    // complaint leaves a red box next to a field the person is mid-way through
    // retyping.
    setFieldError((prev) => (prev[key] ? { ...prev, [key]: undefined } : prev));
  };

  // A regulatory complaint is a legal matter with a clock on it, so the form
  // pins the fields the server will demand instead of letting the request fail.
  const effectiveCategory = form.isRegulatory ? 'SAFETY_CONCERN' : form.category;
  const effectivePriority = form.isRegulatory ? 'CRITICAL' : form.priority;

  const regulatoryError =
    form.isRegulatory && !['SAFETY_CONCERN', 'PROPERTY_DAMAGE'].includes(form.category)
      ? 'A regulatory complaint must be SAFETY_CONCERN or PROPERTY_DAMAGE.'
      : null;

  function payload() {
    return {
      ...(isCustomer ? {} : { customerId: form.customerId }),
      locationId: form.locationId,
      jobId: form.jobId || undefined,
      pestTypeId: form.pestTypeId || undefined,
      category: effectiveCategory,
      channel: form.channel,
      priority: effectivePriority,
      subject: form.subject.trim(),
      description: form.description.trim(),
      locationDetail: form.locationDetail.trim() || undefined,
      occurredAt: form.occurredAt ? new Date(form.occurredAt).toISOString() : undefined,
      reporterName: form.reporterName.trim() || undefined,
      reporterPhone: form.reporterPhone.trim() || undefined,
      reporterEmail: form.reporterEmail.trim() || undefined,
      isRegulatory: form.isRegulatory,
      // A portal login is by definition PORTAL origin. Office intake is DISPATCHER:
      // a complaint phoned in is a phone call the desk took, not a portal report,
      // and the origin is what the service-quality report counts.
      origin: isCustomer ? 'PORTAL' : 'DISPATCHER',
    };
  }

  async function submit() {
    if (regulatoryError) {
      toast.error(regulatoryError);
      return;
    }
    const result = await create.run(payload());
    if (!result.ok) {
      setFieldError(result.error.fields ?? {});
      toast.error(result.error.message);
      return;
    }
    toast.success(`Complaint ${result.data.reference} logged.`);
    onCreated?.(result.data);
  }

  const locationBusy = !isCustomer && !form.customerId;
  const invalid =
    !form.locationId || !form.category || !form.subject.trim() || !form.description.trim();

  return (
    <Modal
      open
      onClose={onClose}
      title="Log a complaint"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button loading={create.pending} disabled={invalid} onClick={submit}>
            Log complaint
          </Button>
        </>
      }
    >
      <div className="stack">
        {!isCustomer && (
          <Field label="Customer" required error={fieldError.customerId}>
            {(p) => (
              <Select
                {...p}
                value={form.customerId}
                onChange={(e) => set('customerId')(e.target.value)}
                placeholder={customers.loading ? 'Loading customers...' : 'Select a customer'}
                disabled={customers.loading}
                options={(customers.data?.items ?? []).map((c) => ({ value: c.id, label: c.name }))}
              />
            )}
          </Field>
        )}

        <Field label="Site" required error={fieldError.locationId}>
          {(p) => (
            <Select
              {...p}
              value={form.locationId}
              onChange={(e) => set('locationId')(e.target.value)}
              placeholder={
                isCustomer
                  ? locations.loading
                    ? 'Loading your sites...'
                    : 'Select a site'
                  : locationBusy
                    ? 'Choose a customer first'
                    : locations.loading
                      ? 'Loading sites...'
                      : 'Select a site'
              }
              disabled={isCustomer ? locations.loading : locationBusy || locations.loading}
              options={(locations.data?.items ?? []).map((l) => ({
                value: l.id,
                label: l.label + (l.isPrimary ? ' (primary)' : ''),
              }))}
            />
          )}
        </Field>

        <Field
          label="Category"
          required
          error={fieldError.category ?? regulatoryError}
          hint="SAFETY_CONCERN and PROPERTY_DAMAGE come first: they are the two a regulator can act on."
        >
          {(p) => (
            <Select
              {...p}
              value={form.category}
              onChange={(e) => set('category')(e.target.value)}
              placeholder="What is this about?"
              options={CATEGORIES.map((c) => ({
                value: c,
                label: c.replace(/_/g, ' ').toLowerCase(),
              }))}
            />
          )}
        </Field>

        <div className="grid grid-2">
          <Field label="Priority" required error={fieldError.priority}>
            {(p) => (
              <Select
                {...p}
                value={effectivePriority}
                onChange={(e) => set('priority')(e.target.value)}
                disabled={form.isRegulatory}
                hint={
                  form.isRegulatory
                    ? 'Forced to CRITICAL: a regulatory complaint cannot be logged lower.'
                    : undefined
                }
                options={PRIORITIES.map((v) => ({ value: v, label: v.toLowerCase() }))}
              />
            )}
          </Field>
          <Field label="How they told us">
            {(p) => (
              <Select
                {...p}
                value={form.channel}
                onChange={(e) => set('channel')(e.target.value)}
                options={[
                  'PHONE',
                  'SMS',
                  'EMAIL',
                  'WHATSAPP',
                  'IN_PERSON',
                  'PORTAL',
                  'SOCIAL_MEDIA',
                ].map((v) => ({ value: v, label: v.replace(/_/g, ' ').toLowerCase() }))}
              />
            )}
          </Field>
        </div>

        <Field label="Subject" required error={fieldError.subject}>
          {(p) => (
            <Input
              {...p}
              maxLength={200}
              value={form.subject}
              onChange={(e) => set('subject')(e.target.value)}
              placeholder="Cockroaches in the staff kitchen"
            />
          )}
        </Field>

        <Field label="What happened" required error={fieldError.description}>
          {(p) => (
            <Textarea
              {...p}
              rows={5}
              maxLength={4000}
              value={form.description}
              onChange={(e) => set('description')(e.target.value)}
              placeholder="In as much detail as they gave it."
            />
          )}
        </Field>

        <div className="grid grid-2">
          <Field
            label="When it happened"
            hint="When they experienced it, not when they reported it."
          >
            {(p) => (
              <Input
                {...p}
                type="datetime-local"
                max={toDateTimeInput(new Date())}
                value={form.occurredAt}
                onChange={(e) => set('occurredAt')(e.target.value)}
              />
            )}
          </Field>
          <Field label="Which pest" error={fieldError.pestTypeId}>
            {(p) => (
              <Select
                {...p}
                value={form.pestTypeId}
                onChange={(e) => set('pestTypeId')(e.target.value)}
                placeholder="Not pest-specific"
                options={(pests.data?.items ?? []).map((x) => ({ value: x.id, label: x.name }))}
              />
            )}
          </Field>
        </div>

        <fieldset className="fieldset">
          <legend className="legend">Who reported it</legend>
          <p className="muted small">
            Often not the account holder: a site manager, a night guard, a neighbour phoning about a
            smell.
          </p>
          <div className="grid grid-2">
            <Field label="Name">
              {(p) => (
                <Input
                  {...p}
                  value={form.reporterName}
                  onChange={(e) => set('reporterName')(e.target.value)}
                />
              )}
            </Field>
            <Field label="Phone" error={fieldError.reporterPhone}>
              {(p) => (
                <Input
                  {...p}
                  type="tel"
                  value={form.reporterPhone}
                  onChange={(e) => set('reporterPhone')(e.target.value)}
                />
              )}
            </Field>
          </div>
          <Field label="Email" error={fieldError.reporterEmail}>
            {(p) => (
              <Input
                {...p}
                type="email"
                value={form.reporterEmail}
                onChange={(e) => set('reporterEmail')(e.target.value)}
              />
            )}
          </Field>
        </fieldset>

        <Field label="Where on site" hint="Gate code, which unit, back entrance.">
          {(p) => (
            <Input
              {...p}
              value={form.locationDetail}
              onChange={(e) => set('locationDetail')(e.target.value)}
            />
          )}
        </Field>

        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={form.isRegulatory}
            onChange={(e) => set('isRegulatory')(e.target.checked)}
          />
          <span>
            <strong>Regulatory or legal matter</strong>
            <br />
            <span className="muted small">
              Locks the category to safety or property damage and the priority to critical. The SLA
              clock starts the moment this is logged.
            </span>
          </span>
        </label>

        {/* jobId is a real column and is captured on intake when the desk has the
            visit in front of it, but the picker is deliberately absent here: a
            job search needs a customer and date range, and half-wiring it to a
            dead dropdown is worse than making the desk attach it from the job or
            the complaint itself. The server accepts it, and triage can add it. */}
      </div>
    </Modal>
  );
}
