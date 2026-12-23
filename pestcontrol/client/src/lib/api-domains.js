/**
 * Domain API bindings.
 *
 * One thin function per operation, named after what the user is doing rather than
 * after the HTTP verb. Pages import from here instead of calling `api.get()` with a
 * hand-typed path, so a route change breaks in one file rather than in twenty.
 *
 * Two conventions keep the pages clean:
 *
 *  1. The response envelope is unwrapped HERE, not in the pages. A list returns
 *     { items, meta } and a single resource returns the resource itself, so no
 *     component ever writes `payload.data.job` and no page has to know that the
 *     server wraps things.
 *
 *  2. Paths mirror the server's router mounts exactly (see src/routes/index.js).
 *     Note the routes where a static segment must be declared before the `/:id`
 *     catch-all on the server: /complaints/metrics, /jobs/board,
 *     /jobs/generate-from-contract/:contractId, /invoices/overdue,
 *     /invoices/from-jobs, /activities/technicians/list.
 */
import { api, unpack, unwrap } from './api.js';

export const authApi = {
  listStaff: async (params) => unpack(await api.get('/api/v1/auth/users', params), 'users'),
  createStaff: async (body) => unwrap(await api.post('/api/v1/auth/users', body), 'user'),
  updateStaff: async (id, body) =>
    unwrap(await api.patch(`/api/v1/auth/users/${id}`, body), 'user'),
};

export const customerApi = {
  list: async (params) => unpack(await api.get('/api/v1/customers', params), 'customers'),
  get: async (id) => unwrap(await api.get(`/api/v1/customers/${id}`), 'customer'),
  create: async (body) => unwrap(await api.post('/api/v1/customers', body), 'customer'),
  update: async (id, body) => unwrap(await api.patch(`/api/v1/customers/${id}`, body), 'customer'),
  summary: async (id) => unwrap(await api.get(`/api/v1/customers/${id}/summary`), 'summary'),
};

export const locationApi = {
  list: async (params) => unpack(await api.get('/api/v1/locations', params), 'locations'),
  get: async (id) => unwrap(await api.get(`/api/v1/locations/${id}`), 'location'),
  create: async (body) => unwrap(await api.post('/api/v1/locations', body), 'location'),
  update: async (id, body) => unwrap(await api.patch(`/api/v1/locations/${id}`, body), 'location'),
  /** Location plus its recent job history, in one call. */
  history: async (id) => {
    const payload = await api.get(`/api/v1/locations/${id}/history`);
    const data = payload?.data ?? {};
    return { location: data.location, jobs: data.jobs ?? [] };
  },
  jobs: async (id, params) => unpack(await api.get(`/api/v1/locations/${id}/jobs`, params), 'jobs'),
  complaints: async (id) => {
    const payload = await api.get(`/api/v1/locations/${id}/complaints`);
    return (payload?.data?.complaints ?? []).map((item) => ({
      ...item,
      location: payload.data.location,
    }));
  },
  setPrimary: async (id) => unwrap(await api.post(`/api/v1/locations/${id}/primary`), 'location'),
};

export const pestApi = {
  list: async (params) => unpack(await api.get('/api/v1/pests', params), 'pests'),
  get: async (id) => unwrap(await api.get(`/api/v1/pests/${id}`), 'pestType'),
  create: async (body) => unwrap(await api.post('/api/v1/pests', body), 'pestType'),
  update: async (id, body) => unwrap(await api.patch(`/api/v1/pests/${id}`, body), 'pestType'),
  archive: async (id) => unwrap(await api.post(`/api/v1/pests/${id}/archive`), 'pestType'),
};

export const pestTypeApi = pestApi;

export const activityApi = {
  list: async (params) => unpack(await api.get('/api/v1/activities', params), 'activities'),
  get: async (id) => unwrap(await api.get(`/api/v1/activities/${id}`), 'activity'),
  create: async (body) => unwrap(await api.post('/api/v1/activities', body), 'activity'),
  update: async (id, body) => unwrap(await api.patch(`/api/v1/activities/${id}`, body), 'activity'),
  archive: async (id) => unwrap(await api.post(`/api/v1/activities/${id}/archive`), 'activity'),

  /** "Who is free to do fogging" - the dispatcher's bench view. */
  listTechnicians: async (params) =>
    unpack(await api.get('/api/v1/activities/technicians/list', params), 'technicians'),
  /** Technicians qualified for one activity. */
  listQualified: async (activityId) =>
    unpack(await api.get(`/api/v1/activities/${activityId}/technicians`), 'technicians'),
  qualify: async (activityId, body) =>
    unwrap(await api.post(`/api/v1/activities/${activityId}/technicians`, body), 'qualification'),
  revokeQualification: async (activityId, userId) =>
    api.del(`/api/v1/activities/${activityId}/technicians/${userId}`),
};

export const contractApi = {
  list: async (params) => unpack(await api.get('/api/v1/contracts', params), 'contracts'),
  get: async (id) => unwrap(await api.get(`/api/v1/contracts/${id}`), 'contract'),
  create: async (body) => unwrap(await api.post('/api/v1/contracts', body), 'contract'),
  update: async (id, body) => unwrap(await api.patch(`/api/v1/contracts/${id}`, body), 'contract'),
  activate: async (id) => unwrap(await api.post(`/api/v1/contracts/${id}/activate`), 'contract'),
  cancel: async (id, body) =>
    unwrap(await api.post(`/api/v1/contracts/${id}/cancel`, body), 'contract'),
  jobs: async (id, params) => unpack(await api.get(`/api/v1/contracts/${id}/jobs`, params), 'jobs'),
};

export const jobApi = {
  list: async (params) => unpack(await api.get('/api/v1/jobs', params), 'jobs'),
  get: async (id) => unwrap(await api.get(`/api/v1/jobs/${id}`), 'job'),
  create: async (body) => unwrap(await api.post('/api/v1/jobs', body), 'job'),
  update: async (id, body) => unwrap(await api.patch(`/api/v1/jobs/${id}`, body), 'job'),
  assign: async (id, body) => unwrap(await api.post(`/api/v1/jobs/${id}/assign`, body), 'job'),
  unassign: async (id, body) => unwrap(await api.post(`/api/v1/jobs/${id}/unassign`, body), 'job'),
  setStatus: async (id, body) => unwrap(await api.post(`/api/v1/jobs/${id}/status`, body), 'job'),
  reschedule: async (id, body) =>
    unwrap(await api.post(`/api/v1/jobs/${id}/reschedule`, body), 'job'),
  cancel: async (id, body) => unwrap(await api.post(`/api/v1/jobs/${id}/cancel`, body), 'job'),
  /** The technician's on-site report. The server also returns the created record. */
  report: async (id, body) => {
    const payload = await api.post(`/api/v1/jobs/${id}/report`, body);
    const data = payload?.data ?? {};
    return {
      job: data.job,
      serviceReport: data.serviceReport,
      suggestedFollowUp: data.suggestedFollowUp,
    };
  },
  setPests: async (id, body) => unwrap(await api.put(`/api/v1/jobs/${id}/pests`, body), 'job'),

  /** The dispatch day board, grouped by technician. */
  board: async (params) => unwrap(await api.get('/api/v1/jobs/board', params), 'board'),

  /** Materialise a contract's schedule into real jobs. */
  generateFromContract: async (contractId, body) =>
    unwrap(await api.post(`/api/v1/jobs/generate-from-contract/${contractId}`, body), 'generation'),
};

export const complaintApi = {
  list: async (params) => unpack(await api.get('/api/v1/complaints', params), 'complaints'),
  get: async (id) => unwrap(await api.get(`/api/v1/complaints/${id}`), 'complaint'),
  create: async (body) => unwrap(await api.post('/api/v1/complaints', body), 'complaint'),
  /**
   * Triage is PATCH /:id, not a free-form edit. Named for what it is: the
   * dispatcher's first pass, and it carries the rules that the schema enforces
   * field-by-field (an omitted field keeps its stored value rather than being
   * reset by a default).
   */
  triage: async (id, body) =>
    unwrap(await api.patch(`/api/v1/complaints/${id}`, body), 'complaint'),
  update: async (id, body) =>
    unwrap(await api.patch(`/api/v1/complaints/${id}`, body), 'complaint'),

  /** The conversation. Responses are ordered and sequence-numbered server-side. */
  addResponse: async (id, body) =>
    unwrap(await api.post(`/api/v1/complaints/${id}/responses`, body), 'response'),
  setStatus: async (id, body) =>
    unwrap(await api.post(`/api/v1/complaints/${id}/status`, body), 'complaint'),
  /** Returns the complaint plus the job the service failure created. */
  escalate: async (id, body) => {
    const payload = await api.post(`/api/v1/complaints/${id}/escalate`, body);
    const data = payload?.data ?? {};
    return { complaint: data.complaint, job: data.job };
  },
  sla: async (id) => unwrap(await api.get(`/api/v1/complaints/${id}/sla`), 'sla'),
  metrics: async (params) => unwrap(await api.get('/api/v1/complaints/metrics', params), 'metrics'),

  /** Free re-visit. Unbillable, and only ever one per complaint. */
  createRemedialJob: async (id, body) => {
    const payload = await api.post(`/api/v1/complaints/${id}/remedial-job`, body);
    const data = payload?.data ?? {};
    return { complaint: data.complaint, job: data.job };
  },
};

export const invoiceApi = {
  list: async (params) => unpack(await api.get('/api/v1/invoices', params), 'invoices'),
  get: async (id) => unwrap(await api.get(`/api/v1/invoices/${id}`), 'invoice'),
  create: async (body) => unwrap(await api.post('/api/v1/invoices', body), 'invoice'),
  update: async (id, body) => unwrap(await api.patch(`/api/v1/invoices/${id}`, body), 'invoice'),
  issue: async (id) => unwrap(await api.post(`/api/v1/invoices/${id}/issue`), 'invoice'),
  void: async (id, body) => unwrap(await api.post(`/api/v1/invoices/${id}/void`, body), 'invoice'),
  /** Returns the payment AND the recalculated invoice - both change server-side. */
  recordPayment: async (id, body) => {
    const payload = await api.post(`/api/v1/invoices/${id}/payments`, body);
    const data = payload?.data ?? {};
    return { payment: data.payment, invoice: data.invoice };
  },
  deletePayment: async (id, paymentId) => {
    const payload = await api.del(`/api/v1/invoices/${id}/payments/${paymentId}`);
    const data = payload?.data ?? {};
    return { payment: data.payment, invoice: data.invoice };
  },
  /** Returns the invoice plus the jobs that were consolidated into it. */
  generateFromJobs: async (body) => {
    const payload = await api.post('/api/v1/invoices/from-jobs', body);
    const data = payload?.data ?? {};
    return { invoice: data.invoice, jobs: data.jobs ?? [] };
  },
  overdue: async () => unwrap(await api.get('/api/v1/invoices/overdue'), 'overdue'),
};

export const staffApi = {
  list: async (params) => unpack(await api.get('/api/v1/auth/users', params), 'users'),
  get: async (id) => unwrap(await api.get('/api/v1/auth/users/' + id), 'user'),
  create: async (body) => unwrap(await api.post('/api/v1/auth/users', body), 'user'),
  update: async (id, body) => unwrap(await api.patch('/api/v1/auth/users/' + id, body), 'user'),
};
