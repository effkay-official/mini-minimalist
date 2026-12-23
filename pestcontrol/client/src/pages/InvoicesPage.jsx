import { useState } from 'react';
import { Link } from 'react-router-dom';

import { useAuth } from '../lib/auth-context.jsx';
import { useApi, useDebounced } from '../lib/hooks.js';
import { useListQuery } from '../lib/useListQuery.js';
import { invoiceApi } from '../lib/api-domains.js';
import { formatDate, formatMoney, statusTone, titleCase } from '../lib/format.js';
import {
  Badge,
  Card,
  Input,
  ListStates,
  PageHeader,
  Pagination,
  Select,
  Table,
} from '../components/ui.jsx';

const STATUSES = ['DRAFT', 'ISSUED', 'PARTIALLY_PAID', 'PAID', 'OVERDUE', 'VOID'];

/**
 * What is owed, not what was billed.
 *
 * The overdue total is fetched separately from the list and deliberately sits
 * above the table: the queue a billing clerk works is the money that has not
 * arrived, and a page of DRAFT invoices can bury that.
 */
export function InvoicesPage() {
  const { user } = useAuth();
  const isOffice = user?.role === 'ADMIN' || user?.role === 'DISPATCHER';

  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounced(search, 350);

  const overdue = useApi(() => invoiceApi.overdue(), [], { skip: !isOffice });

  const list = useListQuery((params) => invoiceApi.list(params), {
    limit: 20,
    extraParams: {
      search: debouncedSearch.trim().length >= 2 ? debouncedSearch.trim() : undefined,
    },
  });

  const items = list.data?.items ?? [];
  const meta = list.data?.meta;

  const overdueTotal = (overdue.data ?? []).reduce((sum, inv) => sum + Number(inv.balance ?? 0), 0);
  const outstanding = (items ?? []).reduce(
    (sum, inv) =>
      ['PAID', 'VOID', 'DRAFT'].includes(inv.status) ? sum : sum + Number(inv.balance ?? 0),
    0,
  );

  return (
    <>
      <PageHeader
        title="Invoices"
        description={
          isOffice
            ? 'Money owed, money received, and the drafts not yet sent.'
            : 'Your invoices and what is still outstanding.'
        }
      />

      <div className="grid grid-3">
        <Stat
          label="Overdue"
          value={formatMoney(overdueTotal)}
          tone={overdueTotal > 0 ? 'danger' : 'success'}
          sub={
            overdue.loading
              ? 'Checking...'
              : `${overdue.data?.length ?? 0} invoice${overdue.data?.length === 1 ? '' : 's'} past due`
          }
        />
        <Stat label="On this page" value={formatMoney(outstanding)} sub="Unpaid balance shown" />
        <Stat
          label="Matching"
          value={meta?.total ?? 0}
          sub={`${meta?.totalPages ?? 0} page${meta?.totalPages === 1 ? '' : 's'}`}
        />
      </div>

      <Card>
        <div className="toolbar">
          <Input
            search
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search invoice number"
            aria-label="Search invoices"
          />
          <Select
            value={list.filters.status ?? ''}
            onChange={(e) => list.setFilter('status', e.target.value)}
            aria-label="Filter by status"
            options={[
              { value: '', label: 'Any status' },
              ...STATUSES.map((s) => ({ value: s, label: titleCase(s) })),
            ]}
          />
        </div>

        <ListStates {...list} empty="No invoices match this view.">
          <Table>
            <thead>
              <tr>
                <th>Number</th>
                {isOffice && <th>Customer</th>}
                <th>Issued</th>
                <th>Due</th>
                <th>Status</th>
                <th>Total</th>
                <th>Paid</th>
                <th>Balance</th>
              </tr>
            </thead>
            <tbody>
              {items.map((inv) => (
                <tr key={inv.id}>
                  <td>
                    <Link to={`/invoices/${inv.id}`} className="link mono">
                      {inv.number}
                    </Link>
                  </td>
                  {isOffice && <td>{inv.customer?.name ?? '—'}</td>}
                  <td>
                    {inv.issuedAt ? formatDate(inv.issuedAt) : <span className="muted">Draft</span>}
                  </td>
                  <td>{inv.dueAt ? formatDate(inv.dueAt) : '—'}</td>
                  <td>
                    <Badge tone={statusTone(inv.status)}>{titleCase(inv.status)}</Badge>
                  </td>
                  <td className="num">{formatMoney(inv.total, inv.currency)}</td>
                  <td className="num">{formatMoney(inv.amountPaid, inv.currency)}</td>
                  <td className="num">
                    {Number(inv.balance) === 0 ? (
                      <span className="muted">—</span>
                    ) : (
                      formatMoney(inv.balance, inv.currency)
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </ListStates>

        <Pagination meta={meta} onPage={list.setPage} />
      </Card>
    </>
  );
}

function Stat({ label, value, sub, tone }) {
  return (
    <Card>
      <div className="stat-label">{label}</div>
      <div className={`stat-value ${tone ?? ''}`}>{value}</div>
      {sub && <div className="muted small">{sub}</div>}
    </Card>
  );
}
