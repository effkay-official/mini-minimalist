import { useMemo, useState } from 'react';
import { activityApi, customerApi, jobApi, locationApi } from '../lib/api-domains.js';
import { useApi, useMutation } from '../lib/hooks.js';
import { fieldErrors } from '../lib/api.js';
import { toDateInput } from '../lib/format.js';
import { Alert, Button, Field, Input, Modal, Select, Textarea } from './ui.jsx';

const PRIORITIES = ['LOW', 'NORMAL', 'HIGH', 'URGENT'];

/**
 * Book a visit.
 *
 * The customer/location/activity selects are dependent: the location list is
 * refetched for the chosen customer, and the activity list drives which
 * technicians are offered (a certified activity should not be assignable to
 * someone unqualified - the server rejects it, but offering it is a trap).
 *
 * Reference is never sent: the API mints JOB-YYYY-NNNN server-side. Sending one
 * would be silently ignored, which is worse than not trying.
 *
 * Mounted only while open (see JobsPage) rather than always-mounted-and-reset.
 * That way the form state IS the initial state, so there is no reset effect to
 * get wrong and a cancelled draft can never leak into the next booking.
 */
export function JobFormModal({ onClose, onCreated, onError }) {
  const customers = useApi(() => customerApi.list({ limit: 100 }), []);
  const activities = useApi(() => activityApi.list({ limit: 100 }), []);

  const [form, setForm] = useState({
    customerId: '',
    locationId: '',
    serviceActivityId: '',
    scheduledDate: toDateInput(),
    windowStart: '',
    windowEnd: '',
    priority: 'NORMAL',
    assignedTechnicianId: '',
    instructions: '',
  });
  const [fieldError, setFieldError] = useState({});

  // Locations depend on the customer, so they are only fetched once one is picked.
  const locations = useApi(
    () => locationApi.list({ customerId: form.customerId, limit: 100 }),
    [form.customerId],
    { skip: !form.customerId },
  );

  // Technicians qualified for the chosen activity, when one requires certification.
  const selectedActivity = useMemo(
    () => (activities.data?.items ?? []).find((item) => item.id === form.serviceActivityId),
    [activities.data, form.serviceActivityId],
  );
  const technicians = useApi(
    () =>
      activityApi.listTechnicians({
        limit: 100,
        serviceActivityId: form.serviceActivityId || undefined,
        qualifiedOnly: selectedActivity?.requiresCertification ? true : undefined,
      }),
    [form.serviceActivityId, selectedActivity?.requiresCertification],
  );

  const create = useMutation((body) => jobApi.create(body));

  function update(key) {
    return (event) => {
      const value = event.target.value;
      setForm((current) => {
        const next = { ...current, [key]: value };
        // Changing the customer invalidates the chosen location.
        if (key === 'customerId') next.locationId = '';
        return next;
      });
    };
  }

  async function handleSubmit() {
    setFieldError({});

    const body = {
      customerId: form.customerId,
      locationId: form.locationId,
      serviceActivityId: form.serviceActivityId,
      scheduledDate: new Date(form.scheduledDate).toISOString(),
      priority: form.priority,
      source: 'SCHEDULE',
    };
    if (form.windowStart) body.windowStart = new Date(form.windowStart).toISOString();
    if (form.windowEnd) body.windowEnd = new Date(form.windowEnd).toISOString();
    if (form.assignedTechnicianId) body.assignedTechnicianId = form.assignedTechnicianId;
    if (form.instructions.trim()) body.instructions = form.instructions.trim();

    const result = await create.run(body);
    if (!result.ok) {
      setFieldError(fieldErrors(result.error));
      onError?.(result.error);
      return;
    }
    onCreated?.(result.data);
    onClose?.();
  }

  const customerOptions = (customers.data?.items ?? []).map((customer) => ({
    value: customer.id,
    label: `${customer.name} (${customer.code})`,
  }));
  const locationOptions = (locations.data?.items ?? []).map((location) => ({
    value: location.id,
    label: `${location.label} — ${location.city}`,
  }));
  const activityOptions = (activities.data?.items ?? []).map((activity) => ({
    value: activity.id,
    label: `${activity.name} (${activity.code})`,
  }));
  const technicianOptions = (technicians.data?.items ?? []).map((tech) => ({
    value: tech.id,
    label: tech.name,
  }));

  return (
    <Modal
      open
      onClose={onClose}
      title="Book a visit"
      wide
      footer={
        <>
          <Button onClick={onClose} disabled={create.pending}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={create.pending}
            disabled={
              !form.customerId || !form.locationId || !form.serviceActivityId || !form.scheduledDate
            }
            onClick={handleSubmit}
          >
            Book visit
          </Button>
        </>
      }
    >
      {create.error && (
        <Alert tone="danger" title="Could not book the visit.">
          {create.error.message}
        </Alert>
      )}

      <div className="form-grid">
        <Field label="Customer" required error={fieldError.customerId}>
          {(props) => (
            <Select
              {...props}
              placeholder={customers.loading ? 'Loading…' : 'Select a customer'}
              options={customerOptions}
              value={form.customerId}
              onChange={update('customerId')}
            />
          )}
        </Field>

        <Field
          label="Site"
          required
          error={fieldError.locationId}
          hint={!form.customerId ? 'Choose a customer first.' : undefined}
        >
          {(props) => (
            <Select
              {...props}
              placeholder={form.customerId ? 'Select a site' : '—'}
              options={locationOptions}
              value={form.locationId}
              disabled={!form.customerId || locations.loading}
              onChange={update('locationId')}
            />
          )}
        </Field>

        <Field label="Service" required error={fieldError.serviceActivityId}>
          {(props) => (
            <Select
              {...props}
              placeholder={activities.loading ? 'Loading…' : 'Select a service'}
              options={activityOptions}
              value={form.serviceActivityId}
              onChange={update('serviceActivityId')}
            />
          )}
        </Field>

        <Field label="Priority">
          {(props) => (
            <Select
              {...props}
              options={PRIORITIES}
              value={form.priority}
              onChange={update('priority')}
            />
          )}
        </Field>

        <Field label="Date" required error={fieldError.scheduledDate}>
          {(props) => (
            <Input
              {...props}
              type="date"
              value={form.scheduledDate}
              onChange={update('scheduledDate')}
            />
          )}
        </Field>

        <Field
          label="Technician"
          error={fieldError.assignedTechnicianId}
          hint={
            selectedActivity?.requiresCertification
              ? 'This service requires certification; only qualified technicians are listed.'
              : 'Optional. Leave blank to book unassigned.'
          }
        >
          {(props) => (
            <Select
              {...props}
              placeholder="Unassigned"
              options={technicianOptions}
              value={form.assignedTechnicianId}
              onChange={update('assignedTechnicianId')}
            />
          )}
        </Field>

        <Field label="Window start" hint="Optional arrival window.">
          {(props) => (
            <Input
              {...props}
              type="datetime-local"
              value={form.windowStart}
              onChange={update('windowStart')}
            />
          )}
        </Field>

        <Field label="Window end">
          {(props) => (
            <Input
              {...props}
              type="datetime-local"
              value={form.windowEnd}
              onChange={update('windowEnd')}
            />
          )}
        </Field>

        <Field
          label="Instructions"
          className="span-2"
          hint="Anything the technician should know on site."
        >
          {(props) => (
            <Textarea
              {...props}
              value={form.instructions}
              onChange={update('instructions')}
              rows={3}
            />
          )}
        </Field>
      </div>
    </Modal>
  );
}
