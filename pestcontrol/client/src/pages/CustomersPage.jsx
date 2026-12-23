import { useState } from 'react';
import { Link } from 'react-router-dom';

import { useAuth } from '../lib/auth-context.jsx';
import { useDebounced } from '../lib/hooks.js';
import { useListQuery } from '../lib/useListQuery.js';
import { customerApi } from '../lib/api-domains.js';
import { statusTone, titleCase } from '../lib/format.js';
import {
  Badge,
  Card,
  Input,
  ListStates,
  PageHeader,
  Pagination,
  Table,
} from '../components/ui.jsx';

export function CustomersPage() {
  const { user: _user } = useAuth();

  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounced(search, 350);

  const list = useListQuery((params) => customerApi.list(params), {
    limit: 20,
    extraParams: {
      search: debouncedSearch.trim().length >= 2 ? debouncedSearch.trim() : undefined,
    },
  });

  const items = list.data?.items ?? [];
  const meta = list.data?.meta;

  return (
    <>
      <PageHeader
        title="Customers"
        description="Accounts, contact details, and how much work they have."
      />

      <Card>
        <div className="toolbar">
          <Input
            search
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name, code, email or phone"
            aria-label="Search customers"
          />
        </div>

        <ListStates {...list} empty="No customers match.">
          <Table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Code</th>
                <th>Type</th>
                <th>Status</th>
                <th>Contact</th>
                <th>Sites</th>
                <th>Jobs</th>
                <th>Complaints</th>
              </tr>
            </thead>
            <tbody>
              {items.map((c) => (
                <tr key={c.id}>
                  <td>
                    <Link to={`/customers/${c.id}`} className="link">
                      {c.name}
                    </Link>
                  </td>
                  <td className="mono">{c.code}</td>
                  <td>{titleCase(c.type)}</td>
                  <td>
                    <Badge tone={statusTone(c.status)}>{titleCase(c.status)}</Badge>
                  </td>
                  <td>
                    <div>{c.contactName}</div>
                    <div className="muted small">{c.email}</div>
                    <div className="muted small">{c.phone}</div>
                  </td>
                  <td>{c._count?.locations ?? 0}</td>
                  <td>{c._count?.jobs ?? 0}</td>
                  <td>{c._count?.complaints ?? 0}</td>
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
