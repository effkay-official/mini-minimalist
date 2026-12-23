import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../lib/auth-context.jsx';
import { useDebounced } from '../lib/hooks.js';
import { useListQuery } from '../lib/useListQuery.js';
import { jobApi } from '../lib/api-domains.js';
import { ROLES } from '../navigation.js';
import { formatDateTime } from '../lib/format.js';
import { useToast } from '../components/toast.jsx';
import { JobFormModal } from '../components/JobFormModal.jsx';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  ListStates,
  PageHeader,
  Pagination,
  Select,
  StatusBadge,
} from '../components/ui.jsx';

const STATUSES = [
  'SCHEDULED',
  'DISPATCHED',
  'EN_ROUTE',
  'IN_PROGRESS',
  'COMPLETED',
  'CANCELLED',
  'NO_SHOW',
];
const PRIORITIES = ['LOW', 'NORMAL', 'HIGH', 'URGENT'];

const PRIORITY_TONE = { LOW: 'muted', NORMAL: 'neutral', HIGH: 'warning', URGENT: 'danger' };

/**
 * The worklist.
 *
 * Same route for all three desk roles, differing only in the request: a
 * TECHNICIAN is pinned to `assignedToMe`, so they get their own queue and cannot
 * see colleagues' work, while the office gets the whole book. That scoping is the
 * server's job (the service narrows it) - sending assignedToMe is a preference
 * that happens to match what the server would enforce anyway.
 */
export function JobsPage() {
  const { user } = useAuth();
  const toast = useToast();
  const [creating, setCreating] = useState(false);
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounced(search, 350);

  const isTechnician = user?.role === ROLES.TECHNICIAN;
  const isOffice = user?.role === ROLES.ADMIN || user?.role === ROLES.DISPATCHER;

  const list = useListQuery((params) => jobApi.list(params), {
    limit: 20,
    // Pinned for technicians, in the filter state rather than the fetcher, so it
    // participates in the change key and a role switch re-queries.
    initialFilters: isTechnician ? { assignedToMe: true } : {},
    // The debounced term, passed through separately from the filter buttons: it
    // changes on a timer rather than on a click, so it must not reset the page.
    extraParams: { search: debouncedSearch },
  });

  function onSearchChange(value) {
    setSearch(value);
  }

  return (
    <>
      <PageHeader
        title={isTechnician ? 'My jobs' : 'Jobs'}
        subtitle={
          isTechnician
            ? 'The visits assigned to you. Open one to start it, complete it, or file the service report.'
            : 'Every booked visit. Use the dispatch board to hand work to technicians.'
        }
        actions={
          isOffice && (
            <Button variant="primary" onClick={() => setCreating(true)}>
              Book a visit
            </Button>
          )
        }
      />

      <Card bodyClass="flush">
        <div className="card-body tight">
          <div className="toolbar">
            <div className="grow">
              <Input
                type="search"
                placeholder="Search by reference or customer…"
                value={search}
                onChange={(event) => onSearchChange(event.target.value)}
                aria-label="Search jobs"
              />
            </div>

            {isOffice && (
              <Select
                aria-label="Filter by status"
                placeholder="Any status"
                options={STATUSES}
                value={list.filters.status ?? ''}
                onChange={(event) => list.setFilter('status', event.target.value)}
              />
            )}

            {isOffice && (
              <Select
                aria-label="Filter by priority"
                placeholder="Any priority"
                options={PRIORITIES}
                value={list.filters.priority ?? ''}
                onChange={(event) => list.setFilter('priority', event.target.value)}
              />
            )}

            <Button size="sm" onClick={list.reload} aria-label="Refresh">
              Refresh
            </Button>
          </div>
        </div>

        <ListStates
          loading={list.loading}
          error={list.error}
          isEmpty={list.items.length === 0}
          onRetry={list.reload}
          colSpan={6}
          empty={
            <EmptyState title="No jobs found">
              {list.filters.search || list.filters.status || list.filters.priority
                ? 'No jobs match these filters.'
                : 'Nothing has been booked yet.'}
            </EmptyState>
          }
        >
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Reference</th>
                  <th>Customer</th>
                  <th>Site</th>
                  <th>Service</th>
                  <th>Scheduled</th>
                  <th>Technician</th>
                  <th>Priority</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {list.items.map((job) => (
                  <tr key={job.id}>
                    <td>
                      <Link to={`/jobs/${job.id}`} className="cell-primary">
                        {job.reference}
                      </Link>
                    </td>
                    <td>
                      <div className="cell-primary">{job.customer?.name ?? '—'}</div>
                      <div className="cell-sub">{job.customer?.code}</div>
                    </td>
                    <td>
                      <div>{job.location?.label ?? '—'}</div>
                      <div className="cell-sub">{job.location?.city}</div>
                    </td>
                    <td>{job.serviceActivity?.name ?? '—'}</td>
                    <td className="nowrap">{formatDateTime(job.scheduledDate)}</td>
                    <td>
                      {job.assignedTechnician?.name ?? <span className="subtle">Unassigned</span>}
                    </td>
                    <td>
                      <Badge tone={PRIORITY_TONE[job.priority] ?? 'neutral'}>{job.priority}</Badge>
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

        {list.items.length > 0 && (
          <div className="card-foot">
            <Pagination meta={list.meta} onPage={list.setPage} />
          </div>
        )}
      </Card>

      {isOffice && creating && (
        <JobFormModal
          onClose={() => setCreating(false)}
          onCreated={(job) => {
            toast.success(`Booked ${job.reference}.`);
            list.reload();
          }}
          onError={(error) => toast.error(error.message)}
        />
      )}
    </>
  );
}
