/**
 * End-to-end API verification.
 *
 * There is no test framework in this project (matching the sibling API), so this
 * is a hand-rolled harness: it starts nothing, assumes a server is already
 * listening on BASE_URL, and drives the real HTTP surface with fetch - the same
 * way a frontend or Postman would. That is deliberate: the things most likely to
 * be wrong in an API (a route not mounted, middleware in the wrong order, a zod
 * schema that rejects a legitimate payload, an authorization hole) only show up
 * through the full stack, not in a unit test of the service.
 *
 * The data it asserts against is the seeded demo set, and it is READ-ONLY apart
 * from a handful of mutations on records created by this run, so it can be run
 * repeatedly: `npm run db:seed && npm run verify:api`.
 *
 * Note: the API rate limits /auth to 20 requests per 15 minutes per IP, and the
 * harness spends most of that budget on a single run, so back-to-back runs will
 * report RATE_LIMITED. That is the limiter working, not a failure.
 *
 * Usage:
 *   node scripts/verify-api.js
 *   BASE_URL=http://localhost:3010 node scripts/verify-api.js
 */
const BASE_URL = process.env.BASE_URL ?? 'http://localhost:3010';
const PASSWORD = 'Password123!';

let passed = 0;
let failed = 0;
const failures = [];

function ok(condition, label) {
  if (condition) {
    passed += 1;
    console.log(`  PASS  ${label}`);
  } else {
    failed += 1;
    failures.push(label);
    console.log(`  FAIL  ${label}`);
  }
}

function section(title) {
  console.log(`\n=== ${title} ===`);
}

/**
 * Thin fetch wrapper returning { status, body }. Never throws on a non-2xx -
 * several checks below assert that an error response comes back with a
 * particular code, which is impossible if the call itself throws.
 */
async function call(method, path, { body, token } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  let parsed;
  try {
    parsed = await res.json();
  } catch {
    // A body-less response (or HTML error page) is not a JSON payload; the
    // callers only ever inspect what is there.
    parsed = null;
  }
  return { status: res.status, body: parsed };
}

async function login(email) {
  const res = await call('POST', '/api/v1/auth/login', { body: { email, password: PASSWORD } });
  if (res.status === 429) {
    // The auth limiter is 20 requests per 15 minutes per IP, which this run
    // shares with the browser/other tools. Report it as what it is instead of
    // dying with a confusing stack trace.
    console.error(
      '\nRATE LIMITED on /auth/login.\n' +
        'The API limits /auth to 20 requests per 15 minutes per IP and this run\n' +
        'has already spent that budget (usually from repeated runs). Wait for the\n' +
        'window to reset, then run again.',
    );
    process.exit(2);
  }
  if (res.status !== 200) {
    throw new Error(`Login failed for ${email}: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return res.body.data;
}

// A unique marker so repeated runs never collide on the unique email/code.
const STAMP = String(Date.now()).slice(-8);

async function main() {
  console.log(`Verifying ${BASE_URL}`);

  // ---------------------------------------------------------------- health
  section('Health and error envelope');
  const health = await call('GET', '/health');
  ok(health.status === 200, 'GET /health returns 200');
  ok(health.body?.data?.database === 'up', 'health reports the database as up');
  ok(health.body?.data?.status === 'ok', 'health reports status ok');

  const missing = await call('GET', '/api/v1/nope');
  ok(missing.status === 404, 'unknown route returns 404');
  ok(missing.body?.error?.code === 'NOT_FOUND', '404 uses the NOT_FOUND error code');
  ok(missing.body?.success === false, 'error responses set success:false');

  // ------------------------------------------------------------------ auth
  section('Authentication and token rotation');
  const admin = await login('admin@pestcontrol.test');
  ok(typeof admin.accessToken === 'string', 'login returns an access token');
  ok(admin.user.role === 'ADMIN', 'admin login reports the ADMIN role');
  const adminToken = admin.accessToken;

  const badLogin = await call('POST', '/api/v1/auth/login', {
    body: { email: 'admin@pestcontrol.test', password: 'wrong-password' },
  });
  ok(badLogin.status === 401, 'wrong password is rejected with 401');
  ok(
    badLogin.body?.error?.code === 'INVALID_CREDENTIALS',
    'wrong password uses INVALID_CREDENTIALS (no user enumeration)',
  );

  const noToken = await call('GET', '/api/v1/customers');
  ok(noToken.status === 401, 'private route without a token returns 401');

  const badToken = await call('GET', '/api/v1/customers', { token: 'not-a-real-token' });
  ok(badToken.status === 401, 'a garbage bearer token returns 401');

  const me = await call('GET', '/api/v1/auth/me', { token: adminToken });
  ok(
    me.status === 200 && me.body.data.user.email === 'admin@pestcontrol.test',
    'GET /auth/me works',
  );

  // Token rotation is exercised on a THROWAWAY admin session rather than the
  // one the rest of the run depends on: triggering reuse detection deliberately
  // revokes the entire token family, which would log the main session out
  // mid-run. It also keeps the login count down, because /auth is rate limited
  // to 20 requests per 15 minutes per IP.
  const disposable = await login('admin@pestcontrol.test');
  const refreshed = await call('POST', '/api/v1/auth/refresh', {
    body: { refreshToken: disposable.refreshToken },
  });
  ok(refreshed.status === 200, 'refresh returns 200');
  ok(
    refreshed.body?.data?.refreshToken !== disposable.refreshToken,
    'refresh rotates the refresh token',
  );

  // The old token is now revoked; presenting it again must be treated as theft.
  const reuse = await call('POST', '/api/v1/auth/refresh', {
    body: { refreshToken: disposable.refreshToken },
  });
  ok(reuse.status === 401, 'replaying a rotated refresh token is rejected');
  ok(
    reuse.body?.error?.code === 'INVALID_REFRESH_TOKEN',
    'reused refresh token uses INVALID_REFRESH_TOKEN',
  );

  // Reuse detection killed the family, so the newly issued one is dead too.
  const afterBreach = await call('POST', '/api/v1/auth/refresh', {
    body: { refreshToken: refreshed.body.data.refreshToken },
  });
  ok(afterBreach.status === 401, 'token reuse revokes the whole family');

  const A = adminToken;

  // ------------------------------------------------------------ validation
  section('Validation');
  const shortPassword = await call('POST', '/api/v1/auth/register', {
    body: { name: 'X', email: `short${STAMP}@test.com`, password: 'abc' },
  });
  ok(shortPassword.status === 400, 'short password is rejected with 400');
  ok(
    shortPassword.body?.error?.code === 'VALIDATION_ERROR',
    'validation failures use VALIDATION_ERROR',
  );
  ok(
    Array.isArray(shortPassword.body?.error?.details),
    'validation failures list per-field details',
  );

  const badJson = await fetch(`${BASE_URL}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{ this is not json',
  });
  ok(badJson.status === 400, 'malformed JSON is rejected with 400');

  // ------------------------------------------------------- role-based access
  section('Role-based access control');
  const dispatcher = await login('dispatch@pestcontrol.test');
  const D = dispatcher.accessToken;
  const technician = await login('tech@pestcontrol.test');
  const T = technician.accessToken;
  const portal = await login('customer@pestcontrol.test');
  const C = portal.accessToken;

  const dispatcherUsers = await call('GET', '/api/v1/auth/users', { token: D });
  ok(dispatcherUsers.status === 403, 'a DISPATCHER cannot list staff accounts (ADMIN only)');

  const adminUsers = await call('GET', '/api/v1/auth/users', { token: A });
  ok(adminUsers.status === 200, 'an ADMIN can list staff accounts');
  ok(adminUsers.body?.data?.users?.length > 0, 'staff list is populated');

  const techCreatingCustomer = await call('POST', '/api/v1/customers', {
    token: T,
    body: { name: 'Rogue Technician Ltd' },
  });
  ok(techCreatingCustomer.status === 403, 'a TECHNICIAN cannot create customers (office only)');

  const portalCreatingCustomer = await call('POST', '/api/v1/customers', {
    token: C,
    body: { name: 'Portal Fraud Ltd' },
  });
  ok(portalCreatingCustomer.status === 403, 'a CUSTOMER portal login cannot create customers');

  // -------------------------------------------------------------- customers
  section('Customers, locations and generated codes');
  const customers = await call('GET', '/api/v1/customers', { token: A });
  ok(customers.status === 200, 'GET /customers returns 200');
  ok(Array.isArray(customers.body?.data?.customers), 'customers list is an array');
  ok(
    typeof customers.body?.meta?.totalPages === 'number',
    'list responses carry a meta block with totalPages',
  );

  const created = await call('POST', '/api/v1/customers', {
    token: A,
    body: { name: `Verify Test Co ${STAMP}`, type: 'BUSINESS', phone: '+2348000000000' },
  });
  ok(created.status === 201, 'POST /customers returns 201');
  const newCustomer = created.body?.data?.customer;
  ok(
    typeof newCustomer?.code === 'string' && newCustomer.code.length > 0,
    'a server-generated customer code is assigned',
  );
  ok(!newCustomer?.code?.includes(STAMP), 'the customer code is a sequence, not client input');

  const noAccessToUsers = await call('GET', '/api/v1/auth/users', {
    token: newCustomer ? A : null,
  });
  ok(noAccessToUsers.status === 200, 'sanity: admin still authorized after customer creation');

  const dupCustomer = await call('POST', '/api/v1/customers', {
    token: A,
    body: { name: 'Duplicate Test' },
  });
  ok(dupCustomer.status === 201, 'a second customer is allowed (codes must not collide)');

  const location = await call('POST', '/api/v1/locations', {
    token: A,
    body: {
      customerId: newCustomer.id,
      label: 'Verify Site',
      addressLine1: '1 Verification Way',
      city: 'Lagos',
      isPrimary: true,
    },
  });
  ok(location.status === 201, 'POST /locations returns 201');
  const site = location.body?.data?.location;
  ok(site?.isPrimary === true, 'the new location is primary');

  const partialCoords = await call('POST', '/api/v1/locations', {
    token: A,
    body: {
      customerId: newCustomer.id,
      label: 'Bad Coords',
      addressLine1: '2 Verification Way',
      city: 'Lagos',
      latitude: 6.5,
    },
  });
  ok(partialCoords.status === 400, 'a half-specified lat/lng pair is rejected');

  const history = await call('GET', `/api/v1/locations/${site.id}/history`, { token: A });
  ok(history.status === 200, 'GET /locations/:id/history returns 200');

  const summary = await call('GET', `/api/v1/customers/${newCustomer.id}/summary`, { token: A });
  ok(summary.status === 200, 'GET /customers/:id/summary returns 200');

  const foreignLocation = await call('POST', '/api/v1/locations', {
    token: A,
    body: { customerId: newCustomer.id, label: 'X', addressLine1: 'Y', city: 'Z' },
  });
  ok(foreignLocation.status === 201, 'a customer can own several locations');

  // --------------------------------------------------------- portal scoping
  section('Customer portal data isolation');
  const portalCustomers = await call('GET', '/api/v1/customers', { token: C });
  const portalCustomerList = portalCustomers.body?.data?.customers ?? [];
  ok(portalCustomerList.length === 1, 'a portal login sees exactly one customer (its own)');
  ok(
    portalCustomerList[0]?.email === 'fatima@sunrisefoods.test',
    'the portal login sees its own customer record',
  );

  const portalLeak = await call('GET', `/api/v1/customers/${newCustomer.id}`, { token: C });
  ok(portalLeak.status === 404, "a portal login gets 404 (not 403) for another customer's record");

  // ---------------------------------------------------- catalogue + activity
  section('Service activities, pests and technician qualifications');
  const activities = await call('GET', '/api/v1/activities', { token: D });
  ok(activities.status === 200, 'GET /activities returns 200');
  const activityList = activities.body?.data?.activities ?? [];
  ok(activityList.length > 0, 'activities are seeded');
  const termite = activityList.find((a) => a.code === 'TERMITE_TREAT');
  ok(Boolean(termite), 'the termite activity is present');
  ok(
    termite?.requiresCertification === true,
    'termite treatment is flagged as requiring certification',
  );

  const pests = await call('GET', '/api/v1/pests', { token: D });
  ok(pests.status === 200, 'GET /pests returns 200');
  ok((pests.body?.data?.pests ?? []).length > 0, 'pest types are seeded');

  const techList = await call('GET', '/api/v1/activities/technicians/list', { token: D });
  ok(techList.status === 200, 'GET /activities/technicians/list returns 200');
  const techs = techList.body?.data?.technicians ?? [];
  ok(techs.length > 0, 'the technician roster is populated');

  // The endpoint deliberately omits `role` from its payload, so the filter has
  // to be checked against an independent source rather than against the field it
  // would have returned. If the roster ever leaked a dispatcher or an admin,
  // every technician-only screen downstream would be quietly wrong.
  const staffRoles = await call('GET', '/api/v1/auth/users?limit=100', { token: A });
  const staff = staffRoles.body?.data?.users ?? [];
  const staffById = new Map(staff.map((u) => [u.id, u.role]));
  const allTechs = staff.filter((u) => u.role === 'TECHNICIAN').length;
  ok(
    techs.length === allTechs,
    `the roster contains exactly the ${allTechs} users with the TECHNICIAN role`,
  );
  ok(
    techs.every((t) => staffById.get(t.id) === 'TECHNICIAN'),
    'no non-technician account appears in the roster',
  );

  const qualified = await call(
    'GET',
    `/api/v1/activities/technicians/list?serviceActivityId=${termite.id}&qualifiedOnly=true`,
    { token: D },
  );
  ok(qualified.status === 200, 'the roster filters by activity + qualification');
  const qualifiedTechs = qualified.body?.data?.technicians ?? [];
  ok(qualifiedTechs.length < techs.length, 'qualification filtering actually narrows the roster');
  ok(
    qualifiedTechs.every((t) =>
      (t.qualifications ?? []).some((q) => q.serviceActivityId === termite.id),
    ),
    'every technician in the filtered roster is actually qualified',
  );

  // -------------------------------------------------------------------- jobs
  section('Jobs, the status machine and technician isolation');
  const jobs = await call('GET', '/api/v1/jobs', { token: A });
  ok(jobs.status === 200, 'GET /jobs returns 200');
  const jobList = jobs.body?.data?.jobs ?? [];
  ok(jobList.length > 0, 'jobs are seeded');
  ok(
    jobList.every((j) => typeof j.reference === 'string'),
    'every job carries a reference',
  );

  const newJob = await call('POST', '/api/v1/jobs', {
    token: D,
    body: {
      customerId: newCustomer.id,
      locationId: site.id,
      serviceActivityId: termite.id,
      scheduledDate: new Date(Date.now() + 86_400_000).toISOString(),
      instructions: `verify job ${STAMP}`,
    },
  });
  ok(newJob.status === 201, 'POST /jobs returns 201');
  const job = newJob.body?.data?.job;
  ok(
    typeof job?.chargeAmount !== 'undefined' && Number(job.chargeAmount) === 380000,
    'the job is priced from the activity standard price',
  );

  const unqualified = techs.find(
    (t) => !(t.qualifications ?? []).some((q) => q.serviceActivityId === termite.id),
  );
  if (unqualified) {
    const rejected = await call('POST', `/api/v1/jobs/${job.id}/assign`, {
      token: D,
      body: { technicianId: unqualified.id },
    });
    ok(rejected.status === 422, 'an uncertified technician cannot be assigned termite work');
    ok(
      rejected.body?.error?.code === 'TECHNICIAN_NOT_QUALIFIED',
      'the rejection uses TECHNICIAN_NOT_QUALIFIED',
    );
  } else {
    ok(true, 'skip: every seeded technician happens to be termite-certified');
  }

  const certified = techs.find((t) =>
    (t.qualifications ?? []).some((q) => q.serviceActivityId === termite.id),
  );
  const assigned = await call('POST', `/api/v1/jobs/${job.id}/assign`, {
    token: D,
    body: { technicianId: certified.id, reason: 'verification run' },
  });
  ok(assigned.status === 200, 'a certified technician can be assigned');
  ok(assigned.body?.data?.job?.status === 'DISPATCHED', 'assigning moves the job to DISPATCHED');
  ok(
    assigned.body?.data?.job?.assignedTechnician?.id === certified.id,
    'the assigned technician is reflected on the job',
  );

  const legalProgress = await call('POST', `/api/v1/jobs/${job.id}/status`, {
    token: D,
    body: { status: 'IN_PROGRESS', note: 'verification' },
  });
  ok(legalProgress.status === 200, 'DISPATCHED -> IN_PROGRESS is allowed');
  ok(legalProgress.body?.data?.job?.status === 'IN_PROGRESS', 'the job is IN_PROGRESS');
  ok(Boolean(legalProgress.body?.data?.job?.startedAt), 'starting the job records startedAt');

  // The machine must refuse a jump that would corrupt invoicing/history.
  const illegal = await call('POST', `/api/v1/jobs/${job.id}/status`, {
    token: D,
    body: { status: 'SCHEDULED' },
  });
  ok(illegal.status === 409, 'IN_PROGRESS -> SCHEDULED is refused');
  ok(
    illegal.body?.error?.code === 'INVALID_STATUS_TRANSITION',
    'the refusal uses INVALID_STATUS_TRANSITION',
  );
  ok(
    Array.isArray(illegal.body?.error?.details?.allowed),
    'the refusal lists the legal next states',
  );

  const techOtherJobs = await call('GET', '/api/v1/jobs', { token: T });
  const techJobList = techOtherJobs.body?.data?.jobs ?? [];
  ok(
    techJobList.every((j) => j.assignedTechnician?.id === technician.user.id),
    'a TECHNICIAN only ever sees jobs assigned to them',
  );

  const techCreatingJob = await call('POST', '/api/v1/jobs', {
    token: T,
    body: {
      customerId: newCustomer.id,
      locationId: site.id,
      serviceActivityId: termite.id,
      scheduledDate: new Date().toISOString(),
    },
  });
  ok(techCreatingJob.status === 403, 'a TECHNICIAN cannot book jobs');

  const report = await call('POST', `/api/v1/jobs/${job.id}/report`, {
    token: T,
    body: {
      summary: 'Verification service report.',
      workPerformed: 'Treated and signed off by the verification harness.',
      chemicalsUsed: [{ name: 'Test Chemical', quantity: 10, unit: 'ml' }],
      followUpRequired: true,
      followUpInDays: 7,
    },
  });
  ok(report.status === 201, 'a technician can file a service report');
  ok(report.body?.data?.job?.status === 'COMPLETED', 'filing the report completes the job');
  ok(Boolean(report.body?.data?.job?.completedAt), 'completion records completedAt');
  ok(
    report.body?.data?.suggestedFollowUp !== undefined,
    'a follow-up is suggested when the report asks for one',
  );

  const secondReport = await call('POST', `/api/v1/jobs/${job.id}/report`, {
    token: T,
    body: { summary: 'Duplicate attempt.' },
  });
  ok(secondReport.status === 409, 'a second service report on the same job is refused');

  const cancelCompleted = await call('POST', `/api/v1/jobs/${job.id}/cancel`, {
    token: D,
    body: { reason: 'too late' },
  });
  ok(cancelCompleted.status === 409, 'a COMPLETED job cannot be cancelled');

  const board = await call('GET', `/api/v1/jobs/board?date=${new Date().toISOString()}`, {
    token: D,
  });
  ok(board.status === 200, 'the dispatch day board returns 200');
  ok(Array.isArray(board.body?.data?.board?.byTechnician), 'the board groups work by technician');

  const techBoard = await call('GET', `/api/v1/jobs/board?date=${new Date().toISOString()}`, {
    token: T,
  });
  ok(techBoard.status === 403, 'a TECHNICIAN cannot open the dispatch board');

  // -------------------------------------------------------------- complaints
  section('Complaints and response - the core module');
  // The portal complaint has to be raised against the portal login's OWN
  // customer, so resolve them from the login itself rather than hardcoding a
  // seeded id that would rot the moment the seed data is edited.
  const ownCustomerId = portalCustomerList[0]?.id;
  const ownLocations = await call('GET', `/api/v1/locations?customerId=${ownCustomerId}`, {
    token: C,
  });
  const ownLocationId = ownLocations.body?.data?.locations?.[0]?.id;
  ok(Boolean(ownLocationId), 'the portal login can list its own sites');

  const complaint = await call('POST', '/api/v1/complaints', {
    token: C,
    body: {
      customerId: ownCustomerId,
      locationId: ownLocationId,
      category: 'SERVICE_QUALITY',
      subject: `Verification complaint ${STAMP}`,
      description: 'Raised by the verification harness to exercise the intake path.',
      reporterName: 'Verify Bot',
    },
  });
  ok(complaint.status === 201, 'a portal customer can raise a complaint');
  const c = complaint.body?.data?.complaint;
  ok(
    typeof c?.reference === 'string' && c.reference.startsWith('CMP-'),
    'the complaint gets a CMP- reference',
  );
  ok(c?.status === 'OPEN', 'a new complaint starts OPEN');
  ok(Boolean(c?.responseDueAt), 'an SLA response deadline is set at intake');
  ok(Boolean(c?.resolutionDueAt), 'an SLA resolution deadline is set at intake');
  ok(c?.channel === 'PORTAL', 'a portal complaint is recorded on the PORTAL channel');
  ok(
    (c?.statusHistory ?? []).length === 1 && c.statusHistory[0].toStatus === 'OPEN',
    'intake records the opening transition in the trail',
  );

  // The portal must NOT be able to raise a complaint against someone else.
  const crossCustomer = await call('POST', '/api/v1/complaints', {
    token: C,
    body: {
      customerId: newCustomer.id,
      locationId: site.id,
      category: 'OTHER',
      subject: 'Cross-customer attempt',
      description: 'Attempting to file against another customer.',
    },
  });
  // Asserted on the specific guard, not just "not 2xx": a 400 from a typo'd
  // field would satisfy a naive status check while leaving the IDOR wide open.
  ok(
    crossCustomer.status >= 400 && crossCustomer.status < 500,
    "a portal login cannot file a complaint against another customer's site",
  );
  ok(
    crossCustomer.body?.error?.code === 'LOCATION_NOT_IN_CUSTOMER',
    'the cross-customer attempt is stopped by the ownership guard, not a side effect',
  );

  // Staff filing on behalf of a customer is legitimate and must still work.
  const mismatchedJob = await call('POST', '/api/v1/complaints', {
    token: D,
    body: {
      customerId: newCustomer.id,
      locationId: site.id,
      jobId: job.id,
      category: 'POOR_RESULTS',
      subject: 'Mismatched job linkage',
      description: 'The job belongs to this customer, so this one is legitimate.',
    },
  });
  ok(mismatchedJob.status === 201, 'a complaint may legitimately cite its own customer job');

  // A job belonging to a DIFFERENT customer must not be attachable, or the
  // complaint page would show one customer the service history of another.
  const otherJob = jobList.find((j) => j.customerId !== newCustomer.id);
  if (otherJob) {
    const badLink = await call('POST', '/api/v1/complaints', {
      token: D,
      body: {
        customerId: newCustomer.id,
        locationId: site.id,
        jobId: otherJob.id,
        category: 'POOR_RESULTS',
        subject: 'Cross-customer job linkage',
        description: 'Attempting to attach another customer job.',
      },
    });
    ok(
      badLink.status === 400 || badLink.status === 404 || badLink.status === 409,
      "a complaint cannot cite another customer's job",
    );
  } else {
    ok(true, 'skip: no cross-customer job available to test linkage with');
  }

  const portalResponse = await call('POST', `/api/v1/complaints/${c.id}/responses`, {
    token: C,
    body: { type: 'UPDATE', message: 'The customer is trying to answer themselves.' },
  });
  ok(
    portalResponse.status === 403,
    'a CUSTOMER cannot write responses (only staff speak for the company)',
  );

  const acknowledged = await call('POST', `/api/v1/complaints/${c.id}/responses`, {
    token: D,
    body: {
      type: 'ACKNOWLEDGEMENT',
      channel: 'PHONE',
      message: 'We have received your complaint and will call you back today.',
    },
  });
  ok(acknowledged.status === 201, 'staff can post the first response');
  ok(acknowledged.body?.data?.response?.sequence === 1, 'the first response is sequence 1');
  ok(
    acknowledged.body?.data?.response?.isVisibleToCustomer === true,
    'a PHONE response is customer-visible',
  );

  const fetched = await call('GET', `/api/v1/complaints/${c.id}`, { token: D });
  ok(fetched.status === 200, 'GET /complaints/:id returns 200');
  ok(
    fetched.body?.data?.complaint?.firstResponseAt,
    'the first response stamps firstResponseAt (the SLA clock stops)',
  );
  ok(
    fetched.body?.data?.complaint?.status === 'ACKNOWLEDGED',
    'an acknowledgement moves OPEN -> ACKNOWLEDGED automatically',
  );
  ok(
    (fetched.body?.data?.complaint?.statusHistory ?? []).length >= 2,
    'status transitions are recorded in the trail',
  );

  const internal = await call('POST', `/api/v1/complaints/${c.id}/responses`, {
    token: D,
    body: { type: 'UPDATE', channel: 'NO_REPLY', message: 'Internal triage note.' },
  });
  ok(
    internal.body?.data?.response?.isVisibleToCustomer === false,
    'a NO_REPLY response is marked internal',
  );

  const portalView = await call('GET', `/api/v1/complaints/${c.id}`, { token: C });
  const portalResponses = portalView.body?.data?.complaint?.responses ?? [];
  ok(
    portalResponses.every((r) => r.isVisibleToCustomer !== false),
    'internal notes are hidden from the customer view',
  );

  const badTransition = await call('POST', `/api/v1/complaints/${c.id}/status`, {
    token: D,
    body: { toStatus: 'OPEN', note: 'going back to the start' },
  });
  ok(badTransition.status === 409, 'ACKNOWLEDGED -> OPEN is refused');
  ok(
    badTransition.body?.error?.code === 'INVALID_STATUS_TRANSITION',
    'the complaint machine refuses illegal transitions too',
  );

  const escalated = await call('POST', `/api/v1/complaints/${c.id}/escalate`, {
    token: D,
    body: { reason: 'verification escalation' },
  });
  ok(escalated.status === 200, 'a complaint can be escalated');
  ok(escalated.body?.data?.complaint?.isEscalated === true, 'escalation sets isEscalated');
  ok(escalated.body?.data?.complaint?.escalationLevel === 1, 'escalation increments the level');

  const sla = await call('GET', `/api/v1/complaints/${c.id}/sla`, { token: D });
  ok(sla.status === 200, 'GET /complaints/:id/sla returns 200');
  ok(
    typeof sla.body?.data?.sla?.responseMet === 'boolean' ||
      sla.body?.data?.sla?.responseMet === null,
    'the SLA report states whether the response was met',
  );

  const remedial = await call('POST', `/api/v1/complaints/${c.id}/remedial-job`, {
    token: D,
    body: {
      serviceActivityId: termite.id,
      scheduledDate: new Date(Date.now() + 86_400_000).toISOString(),
    },
  });
  ok(remedial.status === 201, 'a complaint can spawn a remedial visit');
  const remedialJob = remedial.body?.data?.job;
  ok(
    Number(remedialJob?.chargeAmount) === 0,
    'the remedial visit is unbilled (a service recovery is never charged)',
  );
  ok(remedialJob?.source === 'COMPLAINT', 'the remedial job is sourced from the complaint');
  ok(
    ['HIGH', 'URGENT'].includes(remedialJob?.priority),
    'a remedial visit for a high-priority complaint is prioritised',
  );

  const secondRemedial = await call('POST', `/api/v1/complaints/${c.id}/remedial-job`, {
    token: D,
    body: {
      serviceActivityId: termite.id,
      scheduledDate: new Date(Date.now() + 86_400_000).toISOString(),
    },
  });
  ok(secondRemedial.status === 409, 'a complaint can only ever produce one remedial visit');

  const resolved = await call('POST', `/api/v1/complaints/${c.id}/status`, {
    token: D,
    body: {
      toStatus: 'RESOLVED',
      rootCause: 'Verification root cause.',
      resolutionNotes: 'Handled by the verification harness.',
      satisfactionRating: 4,
    },
  });
  ok(resolved.status === 200, 'ACKNOWLEDGED -> RESOLVED is allowed');
  ok(Boolean(resolved.body?.data?.complaint?.resolvedAt), 'resolving stamps resolvedAt');

  const metrics = await call('GET', '/api/v1/complaints/metrics', { token: D });
  ok(metrics.status === 200, 'GET /complaints/metrics returns 200');
  ok(metrics.body?.data?.metrics !== undefined, 'the metrics payload is returned');

  const techMetrics = await call('GET', '/api/v1/complaints/metrics', { token: T });
  ok(techMetrics.status === 403, 'a TECHNICIAN cannot read complaint metrics');

  const listComplaints = await call('GET', '/api/v1/complaints', { token: D });
  ok(listComplaints.status === 200, 'GET /complaints returns 200');
  ok(Array.isArray(listComplaints.body?.data?.complaints), 'the complaint list is an array');

  const searchRef = await call('GET', '/api/v1/complaints?search=CMP-', { token: D });
  ok(searchRef.status === 200, 'complaints are searchable by reference');

  const breached = await call('GET', '/api/v1/complaints?breached=true', { token: D });
  ok(breached.status === 200, 'the breached-SLA filter returns 200');
  ok(
    (breached.body?.data?.complaints ?? []).every(
      (x) => x.status !== 'CLOSED' && x.status !== 'RESOLVED',
    ),
    'the breached filter only returns unresolved complaints',
  );

  // ---------------------------------------------------------------- invoices
  section('Invoices, decimal money and payments');
  const invoice = await call('POST', '/api/v1/invoices', {
    token: A,
    body: { customerId: newCustomer.id, subtotal: 100, discount: 10 },
  });
  ok(invoice.status === 201, 'POST /invoices returns 201');
  const inv = invoice.body?.data?.invoice;
  // 100 - 10 discount, then 7.5% VAT on the discounted 90 = 6.75 -> 96.75.
  ok(Number(inv?.taxAmount) === 6.75, 'tax is charged on the discounted amount (6.75)');
  ok(Number(inv?.total) === 96.75, 'the invoice total is exact (96.75)');
  ok(Number(inv?.balance) === 96.75, 'the balance equals the total on a fresh invoice');
  ok(inv?.status === 'DRAFT', 'a new invoice starts as DRAFT');
  ok(
    typeof inv?.number === 'string' && inv.number.startsWith('INV-'),
    'the invoice gets an INV- number',
  );

  // Raising the discount on a draft must cascade through tax, total and
  // balance. 100 - 50 = 50 net, 7.5% of 50 = 3.75 tax, 53.75 total. This also
  // means the payment flow below must start from 53.75, not 96.75.
  const edited = await call('PATCH', `/api/v1/invoices/${inv.id}`, {
    token: A,
    body: { discount: 50 },
  });
  ok(edited.status === 200, 'a DRAFT invoice can be edited');
  const editedInv = edited.body?.data?.invoice;
  ok(
    Number(editedInv?.taxAmount) === 3.75,
    'editing the draft recomputes tax on the new discounted amount',
  );
  ok(Number(editedInv?.total) === 53.75, 'the total is recomputed after the edit');
  ok(Number(editedInv?.balance) === 53.75, 'the balance tracks the new total');

  const payDraft = await call('POST', `/api/v1/invoices/${inv.id}/payments`, {
    token: A,
    body: { amount: 10, method: 'CASH' },
  });
  ok(payDraft.status === 409, 'payments against a DRAFT invoice are refused');

  const issued = await call('POST', `/api/v1/invoices/${inv.id}/issue`, { token: A });
  ok(issued.status === 200, 'an invoice can be issued with no request body at all');
  ok(issued.body?.data?.invoice?.status === 'ISSUED', 'issuing moves DRAFT -> ISSUED');
  ok(Boolean(issued.body?.data?.invoice?.dueAt), 'issuing sets a due date');

  const editAfterIssue = await call('PATCH', `/api/v1/invoices/${inv.id}`, {
    token: A,
    body: { discount: 10 },
  });
  ok(
    editAfterIssue.status === 409,
    'an ISSUED invoice can no longer be edited (the customer already has it)',
  );

  const tooMuch = await call('POST', `/api/v1/invoices/${inv.id}/payments`, {
    token: A,
    body: { amount: 10000, method: 'CASH' },
  });
  ok(tooMuch.status === 409, 'overpaying an invoice is refused');
  ok(
    tooMuch.body?.error?.code === 'PAYMENT_EXCEEDS_BALANCE',
    'the overpayment uses PAYMENT_EXCEEDS_BALANCE',
  );

  // 53.75 - 46.75 = 7.00 exactly; the point is that Decimal, not float, is doing
  // the arithmetic, since 53.75 - 46.75 in binary floating point is not clean.
  const half = await call('POST', `/api/v1/invoices/${inv.id}/payments`, {
    token: A,
    body: { amount: 46.75, method: 'MOBILE_MONEY', reference: 'VER-123' },
  });
  ok(half.status === 201, 'a partial payment is accepted');
  ok(
    half.body?.data?.invoice?.status === 'PARTIALLY_PAID',
    'a partial payment moves the invoice to PARTIALLY_PAID',
  );
  ok(
    Number(half.body?.data?.invoice?.balance) === 7,
    'the balance is exactly 7 after paying 46.75 of 53.75',
  );

  const rest = await call('POST', `/api/v1/invoices/${inv.id}/payments`, {
    token: A,
    body: { amount: 7, method: 'BANK_TRANSFER' },
  });
  ok(rest.status === 201, 'the balance can be settled');
  ok(rest.body?.data?.invoice?.status === 'PAID', 'settling the balance moves the invoice to PAID');
  ok(Number(rest.body?.data?.invoice?.balance) === 0, 'a paid invoice has a zero balance');
  ok(Boolean(rest.body?.data?.invoice?.paidAt), 'a paid invoice records paidAt');

  const voidPaid = await call('POST', `/api/v1/invoices/${inv.id}/void`, {
    token: A,
    body: { reason: 'attempting to void a settled invoice' },
  });
  ok(voidPaid.status === 409, 'a PAID invoice cannot be voided');

  const overdue = await call('GET', '/api/v1/invoices/overdue', { token: A });
  ok(overdue.status === 200, 'GET /invoices/overdue returns 200');
  ok(
    Array.isArray(overdue.body?.data?.overdue?.invoices),
    'the overdue screen returns an invoice array',
  );

  // ------------------------------------------------------------- protection
  section('No destructive endpoints and integrity guards');
  const delLocation = await call('DELETE', `/api/v1/locations/${site.id}`, { token: A });
  ok(
    delLocation.status === 404,
    'there is no DELETE /locations/:id (sites are deactivated, never removed)',
  );
  const delJob = await call('DELETE', `/api/v1/jobs/${job.id}`, { token: A });
  ok(delJob.status === 404, 'there is no DELETE /jobs/:id (jobs are cancelled, never removed)');
  const delComplaint = await call('DELETE', `/api/v1/complaints/${c.id}`, { token: A });
  ok(
    delComplaint.status === 404,
    'there is no DELETE /complaints/:id (complaints are closed, never removed)',
  );

  const deactivateBusy = await call('PATCH', `/api/v1/locations/${site.id}`, {
    token: A,
    body: { status: 'INACTIVE' },
  });
  ok(
    deactivateBusy.status === 200 || deactivateBusy.status === 409,
    'deactivating a site with pending work is either allowed or explicitly blocked',
  );

  // ----------------------------------------------------------------- logout
  section('Logout');
  // Reuses the portal session, which is finished with by this point, so logout
  // costs no extra login against the tight /auth rate limit. It also matters
  // that this token has NOT been revoked by the reuse test above: otherwise the
  // 401 afterwards would pass for the wrong reason.
  const logout = await call('POST', '/api/v1/auth/logout', {
    body: { refreshToken: portal.refreshToken },
  });
  ok(logout.status === 200, 'logout returns 200');
  const afterLogout = await call('POST', '/api/v1/auth/refresh', {
    body: { refreshToken: portal.refreshToken },
  });
  ok(afterLogout.status === 401, 'a logged-out refresh token cannot be used');
  ok(
    afterLogout.body?.error?.code === 'INVALID_REFRESH_TOKEN',
    'logging out really does revoke the refresh token',
  );

  // ----------------------------------------------------------------- report
  console.log(`\n${'='.repeat(60)}`);
  console.log(`PASSED: ${passed}   FAILED: ${failed}`);
  if (failures.length) {
    console.log('\nFailed checks:');
    for (const f of failures) console.log(`  - ${f}`);
  }
  console.log('='.repeat(60));
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error('\nVerification harness crashed:', err);
  process.exit(1);
});
