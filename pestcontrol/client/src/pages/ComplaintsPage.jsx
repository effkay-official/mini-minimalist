import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';

import { useAuth } from '../lib/auth-context.jsx';
import { useDebounced } from '../lib/hooks.js';
import { useListQuery } from '../lib/useListQuery.js';
import { complaintApi } from '../lib/api-domains.js';
import { formatDateTime, relativeTime, statusTone, titleCase } from '../lib/format.js';
import { ComplaintFormModal } from '../components/ComplaintFormModal.jsx';
import {
  Badge,
  Button,
  Card,
  Input,
  ListStates,
  PageHeader,
  Pagination,
  Select,
  Table,
} from '../components/ui.jsx';

// The two queues the complaint desk actually works: my desk, and everything that
// has missed a deadline. `breached` is computed by the server from the SLA clock,
// so it cannot drift out of date the way a client-side comparison would.
const QUICK_FILTERS = [
  { key: '', label: 'All open' },
  { key: 'mine', label: 'My desk' },
  { key: 'breached', label: 'Breached' },
  { key: 'escalated', label: 'Escalated' },
];

const STATUSES = [
  'OPEN',
  'ACKNOWLEDGED',
  'INVESTIGATING',
  'ACTION_PLANNED',
  'RESOLVED',
  'CLOSED',
  'REJECTED',
];
const PRIORITIES = ['LOW', 'NORMAL', 'HIGH', 'CRITICAL'];
const CATEGORIES = [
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
];

export function ComplaintsPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const isOffice = user?.role === 'ADMIN' || user?.role === 'DISPATCHER';

  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounced(search, 350);
  const [quick, setQuick] = useState('');
  const [creating, setCreating] = useState(false);

  const list = useListQuery((params) => complaintApi.list(params), {
    limit: 20,
    // The quick chips are the commonest views and are derived from `quick` rather
    // than being separate filter state: a chip is a mode, not an accumulating
    // filter, and deriving it keeps the chip row and the query in agreement.
    extraParams: {
      search: debouncedSearch.trim().length >= 2 ? debouncedSearch.trim() : undefined,
      // The complaint book is worked newest-first; the breach view is the one
      // where the soonest deadline first is what you want.
      sort: quick === 'breached' ? 'responseDueAt' : 'createdAt',
      ...(quick === 'mine' ? { assignedToMe: true } : {}),
      ...(quick === 'breached' ? { breached: true } : {}),
      ...(quick === 'escalated' ? { escalated: true } : {}),
    },
  });

  // Changing a chip or a filter starts a new view, so back to page 1: page 4 of
  // the previous filter is rarely a page that exists in the next one.
  function changeQuick(value) {
    setQuick(value);
    list.setPage(1);
  }

  const items = list.data?.items ?? [];
  const meta = list.data?.meta;

  return (
    <>
      <PageHeader
        title="Complaints"
        description="The complaint book: every report, who owns it, and whether we are inside the clock."
        actions={
          // Customers can log their own complaint through the portal, so intake is
          // not an office-only privilege. The server resolves their customer from
          // the session, so nothing about identity is trusted from the browser.
          <Button onClick={() => setCreating(true)}>Log complaint</Button>
        }
      />

      {isOffice && (
        <div className="row wrap gap-sm">
          {QUICK_FILTERS.map((f) => (
            <button
              key={f.key}
              type="button"
              className={`chip ${quick === f.key ? 'chip-active' : ''}`}
              onClick={() => changeQuick(f.key)}
            >
              {f.label}
            </button>
          ))}
        </div>
      )}

      <Card>
        <div className="toolbar">
          <Input
            search
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search reference or subject"
            aria-label="Search complaints"
          />
          {isOffice && (
            <>
              <Select
                value={list.filters.status ?? ''}
                onChange={(e) => list.setFilter('status', e.target.value)}
                aria-label="Filter by status"
                options={[
                  { value: '', label: 'Any status' },
                  ...STATUSES.map((s) => ({ value: s, label: titleCase(s) })),
                ]}
              />
              <Select
                value={list.filters.priority ?? ''}
                onChange={(e) => list.setFilter('priority', e.target.value)}
                aria-label="Filter by priority"
                options={[
                  { value: '', label: 'Any priority' },
                  ...PRIORITIES.map((p) => ({ value: p, label: titleCase(p) })),
                ]}
              />
              <Select
                value={list.filters.category ?? ''}
                onChange={(e) => list.setFilter('category', e.target.value)}
                aria-label="Filter by category"
                options={[
                  { value: '', label: 'Any category' },
                  ...CATEGORIES.map((c) => ({ value: c, label: titleCase(c) })),
                ]}
              />
            </>
          )}
        </div>

        <ListStates
          {...list}
          empty="No complaints match this view."
          emptyHint={
            quick === 'breached'
              ? 'Nothing has missed a deadline. That is the good outcome.'
              : undefined
          }
        >
          <Table>
            <thead>
              <tr>
                <th>Reference</th>
                {isOffice && <th>Customer</th>}
                <th>Category</th>
                <th>Priority</th>
                <th>Status</th>
                <th>Owner</th>
                <th>Responses</th>
                <th>Response due</th>
              </tr>
            </thead>
            <tbody>
              {items.map((c) => (
                <tr key={c.id}>
                  <td>
                    <Link to={`/complaints/${c.id}`} className="link mono">
                      {c.reference}
                    </Link>
                    <div className="truncate muted small" title={c.subject}>
                      {c.subject}
                    </div>
                  </td>
                  {isOffice && <td>{c.customer?.name ?? '—'}</td>}
                  <td>
                    {titleCase(c.category)}
                    {c.isRegulatory && (
                      <div>
                        <Badge tone="danger">Regulatory</Badge>
                      </div>
                    )}
                  </td>
                  <td>
                    <Badge
                      tone={c.priority === 'CRITICAL' || c.priority === 'HIGH' ? 'danger' : 'muted'}
                    >
                      {titleCase(c.priority)}
                    </Badge>
                  </td>
                  <td>
                    <Badge tone={statusTone(c.status)}>{titleCase(c.status)}</Badge>
                    {c.escalatedAt && <div className="small danger">Escalated</div>}
                  </td>
                  <td>{c.owner?.name ?? <span className="muted">Unassigned</span>}</td>
                  <td>{c._count?.responses ?? 0}</td>
                  <td title={formatDateTime(c.responseDueAt)}>{relativeTime(c.responseDueAt)}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        </ListStates>

        <Pagination meta={meta} onPage={list.setPage} />
      </Card>

      {creating && (
        <ComplaintFormModal
          onClose={() => setCreating(false)}
          onCreated={(complaint) => {
            setCreating(false);
            // Straight to the complaint: the reference and the SLA deadline are
            // both minted by the server and are what the person needs next.
            navigate(`/complaints/${complaint.id}`);
          }}
        />
      )}
    </>
  );
}
