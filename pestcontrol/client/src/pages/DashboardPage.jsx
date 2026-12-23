import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../lib/auth-context.jsx';
import { useApi } from '../lib/hooks.js';
import { complaintApi, invoiceApi, jobApi } from '../lib/api-domains.js';
import { ROLES } from '../navigation.js';
import { formatDateTime, formatMoney, relativeTime } from '../lib/format.js';
import {
  Button,
  Card,
  EmptyState,
  ListStates,
  PageHeader,
  Stat,
  StatusBadge,
} from '../components/ui.jsx';

/**
 * Dashboard.
 *
 * One route, three audiences. The role decides which queries run, which matters
 * for more than presentation: a CUSTOMER calling /complaints/metrics or
 * /invoices/overdue would be refused by the API, so those calls must not be made
 * at all rather than made and swallowed. Each role's branch only issues requests
 * it is allowed to make.
 */
export function DashboardPage() {
  const { user } = useAuth();

  if (user?.role === ROLES.TECHNICIAN) return <TechnicianDashboard />;
  if (user?.role === ROLES.CUSTOMER) return <CustomerDashboard />;
  return <OfficeDashboard />;
}

function useTodayRange() {
  // Stable for the mount lifetime so dependent useApi calls don't refetch every render.
  return useMemo(() => {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const end = new Date();
    end.setHours(23, 59, 59, 999);
    return { from: start.toISOString(), to: end.toISOString() };
  }, []);
}

/* ------------------------------------------------------------------ office */

function OfficeDashboard() {
  const { from, to } = useTodayRange();

  const metrics = useApi(() => complaintApi.metrics(), []);
  const todaysJobs = useApi(
    () => jobApi.list({ from, to, limit: 100, sort: 'scheduledDate', direction: 'asc' }),
    [from, to],
  );
  const overdue = useApi(() => invoiceApi.overdue(), []);

  const jobs = todaysJobs.data?.items ?? [];
  const overdueItems = overdue.data ?? [];
  const overdueTotal = overdueItems.reduce((sum, inv) => sum + Number(inv.balance ?? 0), 0);
  const m = metrics.data;

  const unassigned = jobs.filter((job) => !job.assignedTechnicianId).length;
  const openNow = jobs.filter((job) =>
    ['DISPATCHED', 'EN_ROUTE', 'IN_PROGRESS'].includes(job.status),
  ).length;

  return (
    <>
      <PageHeader
        title="Operations overview"
        subtitle={new Date().toLocaleDateString(undefined, {
          weekday: 'long',
          day: 'numeric',
          month: 'long',
          year: 'numeric',
        })}
      />

      <div className="stat-grid">
        <Stat label="Jobs today" value={jobs.length} hint={`${unassigned} unassigned`} />
        <Stat label="In the field now" value={openNow} hint="Dispatched, en route or on site" />
        <Stat
          label="Open complaints"
          value={m?.openTotal ?? 'â€”'}
          hint={
            m ? `${m.unassignedTotal} unowned Â· ${m.breachedResponse} past first-response SLA` : ''
          }
          tone={m?.breachedResponse > 0 ? 'danger' : undefined}
        />
        <Stat
          label="Arrears"
          value={formatMoney(overdueTotal)}
          hint={`${overdueItems.length} overdue invoice(s)`}
          money
          tone={overdueItems.length > 0 ? 'warning' : undefined}
        />
      </div>

      <div className="row" style={{ alignItems: 'flex-start', gap: 'var(--s-5)' }}>
        <Card
          title="Today's schedule"
          className="grow"
          bodyClass="flush"
          actions={
            <Link to="/dispatch">
              <Button size="sm">Dispatch board</Button>
            </Link>
          }
        >
          <ListStates
            loading={todaysJobs.loading}
            error={todaysJobs.error}
            isEmpty={jobs.length === 0}
            onRetry={todaysJobs.reload}
            colSpan={4}
            empty={
              <EmptyState title="Nothing booked today">
                There are no visits on the schedule for today.
              </EmptyState>
            }
          >
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>Customer</th>
                    <th>Service</th>
                    <th>Technician</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {jobs.slice(0, 8).map((job) => (
                    <tr key={job.id} className="clickable">
                      <td className="nowrap">
                        {formatDateTime(job.windowStart ?? job.scheduledDate)}
                      </td>
                      <td>
                        <Link to={`/jobs/${job.id}`} className="cell-primary">
                          {job.customer?.name ?? job.reference}
                        </Link>
                      </td>
                      <td>{job.serviceActivity?.name ?? 'â€”'}</td>
                      <td>
                        {job.assignedTechnician?.name ?? <span className="subtle">Unassigned</span>}
                      </td>
                      <td>
                        <StatusBadge status={job.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </ListStates>
        </Card>
      </div>

      <div className="row" style={{ alignItems: 'flex-start', gap: 'var(--s-5)' }}>
        <Card
          title="Complaint desk"
          className="grow"
          actions={
            <Link to="/complaints">
              <Button size="sm">Open queue</Button>
            </Link>
          }
        >
          {metrics.loading ? (
            <p className="muted">Loadingâ€¦</p>
          ) : metrics.error ? (
            <p className="muted">Could not load complaint metrics.</p>
          ) : (
            <dl className="detail-grid">
              <div className="detail">
                <dt>Open</dt>
                <dd>{m.openTotal}</dd>
              </div>
              <div className="detail">
                <dt>Unowned</dt>
                <dd>{m.unassignedTotal}</dd>
              </div>
              <div className="detail">
                <dt>First-response breaches</dt>
                <dd>{m.breachedResponse}</dd>
              </div>
              <div className="detail">
                <dt>Resolution breaches</dt>
                <dd>{m.breachedResolution}</dd>
              </div>
              <div className="detail">
                <dt>Avg. first response</dt>
                <dd>
                  {m.averageMinutesToFirstResponse != null
                    ? `${Math.round(m.averageMinutesToFirstResponse)} min`
                    : 'â€”'}
                </dd>
              </div>
              <div className="detail">
                <dt>Avg. resolution</dt>
                <dd>
                  {m.averageHoursToResolution != null
                    ? `${Math.round(m.averageHoursToResolution)} h`
                    : 'â€”'}
                </dd>
              </div>
            </dl>
          )}
        </Card>

        <Card
          title="Overdue invoices"
          className="grow"
          bodyClass="flush"
          actions={
            <Link to="/invoices">
              <Button size="sm">All invoices</Button>
            </Link>
          }
        >
          <ListStates
            loading={overdue.loading}
            error={overdue.error}
            isEmpty={overdueItems.length === 0}
            onRetry={overdue.reload}
            empty={
              <EmptyState title="Nothing overdue" action={null}>
                Every issued invoice is within terms.
              </EmptyState>
            }
          >
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Invoice</th>
                    <th>Customer</th>
                    <th>Due</th>
                    <th className="num">Balance</th>
                  </tr>
                </thead>
                <tbody>
                  {overdueItems.slice(0, 8).map((invoice) => (
                    <tr key={invoice.id}>
                      <td>
                        <Link to={`/invoices/${invoice.id}`} className="cell-primary">
                          {invoice.number}
                        </Link>
                      </td>
                      <td>{invoice.customer?.name ?? 'â€”'}</td>
                      <td className="nowrap">{relativeTime(invoice.dueAt)}</td>
                      <td className="num">{formatMoney(invoice.balance, invoice.currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </ListStates>
        </Card>
      </div>
    </>
  );
}

/* -------------------------------------------------------------- technician */

function TechnicianDashboard() {
  const { from, to } = useTodayRange();
  const today = useApi(
    () =>
      jobApi.list({
        assignedToMe: true,
        from,
        to,
        sort: 'scheduledDate',
        direction: 'asc',
        limit: 50,
      }),
    [from, to],
  );
  const jobs = today.data?.items ?? [];

  return (
    <>
      <PageHeader
        title="My day"
        subtitle="Your assigned visits for today. Open a job to update its status or file the service report."
      />

      <div className="stat-grid">
        <Stat label="Visits today" value={jobs.length} />
        <Stat
          label="Outstanding"
          value={
            jobs.filter((job) => !['COMPLETED', 'CANCELLED', 'NO_SHOW'].includes(job.status)).length
          }
          hint="Still to be completed"
        />
        <Stat
          label="Completed"
          value={jobs.filter((job) => job.status === 'COMPLETED').length}
          tone="success"
        />
      </div>

      <Card title="Today's visits" bodyClass="flush">
        <ListStates
          loading={today.loading}
          error={today.error}
          isEmpty={jobs.length === 0}
          onRetry={today.reload}
          colSpan={3}
          empty={<EmptyState title="No visits booked for today">Enjoy the quiet.</EmptyState>}
        >
          <div className="stack" style={{ padding: 'var(--s-4)' }}>
            {jobs.map((job) => (
              <Link
                key={job.id}
                to={`/jobs/${job.id}`}
                className="card"
                style={{ padding: 'var(--s-4)', display: 'block' }}
              >
                <div className="row">
                  <div className="stack" style={{ gap: 2, minWidth: 0 }}>
                    <span className="strong">{job.customer?.name}</span>
                    <span className="muted">
                      {job.location?.label} Â· {job.location?.city}
                    </span>
                    <span className="subtle">
                      {job.serviceActivity?.name} Â·{' '}
                      {formatDateTime(job.windowStart ?? job.scheduledDate)}
                    </span>
                  </div>
                  <span className="push">
                    <StatusBadge status={job.status} />
                  </span>
                </div>
              </Link>
            ))}
          </div>
        </ListStates>
      </Card>
    </>
  );
}

/* ---------------------------------------------------------------- customer */

function CustomerDashboard() {
  const jobs = useApi(
    () => jobApi.list({ limit: 5, sort: 'scheduledDate', direction: 'desc' }),
    [],
  );
  const invoices = useApi(() => invoiceApi.list({ limit: 5 }), []);
  const complaints = useApi(() => complaintApi.list({ limit: 5 }), []);

  const jobItems = jobs.data?.items ?? [];
  const invoiceItems = invoices.data?.items ?? [];
  const complaintItems = complaints.data?.items ?? [];
  const outstanding = invoiceItems.reduce((sum, invoice) => sum + Number(invoice.balance ?? 0), 0);

  return (
    <>
      <PageHeader
        title="Your service"
        subtitle="Recent visits, invoices and complaints for your account."
      />

      <div className="stat-grid">
        <Stat label="Upcoming & recent visits" value={jobItems.length} />
        <Stat
          label="Outstanding balance"
          value={formatMoney(outstanding)}
          money
          tone={outstanding > 0 ? 'warning' : 'success'}
        />
        <Stat
          label="Open complaints"
          value={
            complaintItems.filter((c) => !['CLOSED', 'RESOLVED', 'REJECTED'].includes(c.status))
              .length
          }
        />
      </div>

      <Card
        title="Recent visits"
        bodyClass="flush"
        actions={
          <Link to="/jobs">
            <Button size="sm">All visits</Button>
          </Link>
        }
      >
        <ListStates
          loading={jobs.loading}
          error={jobs.error}
          isEmpty={jobItems.length === 0}
          onRetry={jobs.reload}
          empty={
            <EmptyState title="No visits yet">Your service history will appear here.</EmptyState>
          }
        >
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Scheduled</th>
                  <th>Service</th>
                  <th>Site</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {jobItems.map((job) => (
                  <tr key={job.id} className="clickable">
                    <td className="nowrap">
                      <Link to={`/jobs/${job.id}`} className="cell-primary">
                        {formatDateTime(job.scheduledDate)}
                      </Link>
                    </td>
                    <td>{job.serviceActivity?.name ?? 'â€”'}</td>
                    <td>{job.location?.label ?? 'â€”'}</td>
                    <td>
                      <StatusBadge status={job.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </ListStates>
      </Card>

      <Card
        title="Recent invoices"
        bodyClass="flush"
        actions={
          <Link to="/invoices">
            <Button size="sm">All invoices</Button>
          </Link>
        }
      >
        <ListStates
          loading={invoices.loading}
          error={invoices.error}
          isEmpty={invoiceItems.length === 0}
          onRetry={invoices.reload}
          empty={
            <EmptyState title="No invoices yet" action={null}>
              Nothing has been billed to your account.
            </EmptyState>
          }
        >
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Invoice</th>
                  <th>Issued</th>
                  <th className="num">Total</th>
                  <th className="num">Balance</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {invoiceItems.map((invoice) => (
                  <tr key={invoice.id} className="clickable">
                    <td>
                      <Link to={`/invoices/${invoice.id}`} className="cell-primary">
                        {invoice.number}
                      </Link>
                    </td>
                    <td className="nowrap">{formatDateTime(invoice.issuedAt)}</td>
                    <td className="num">{formatMoney(invoice.total, invoice.currency)}</td>
                    <td className="num">{formatMoney(invoice.balance, invoice.currency)}</td>
                    <td>
                      <StatusBadge status={invoice.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </ListStates>
      </Card>
    </>
  );
}
