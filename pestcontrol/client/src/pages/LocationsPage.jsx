import { useDebounced } from '../lib/hooks.js';
import { useListQuery } from '../lib/useListQuery.js';
import { locationApi } from '../lib/api-domains.js';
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
import { useState } from 'react';
import { useAuth } from '../lib/auth-context.jsx';

export function LocationsPage() {
  const { user } = useAuth();
  const isCustomer = user?.role === 'CUSTOMER';
  const [search, setSearch] = useState('');
  const debounced = useDebounced(search, 350);
  const list = useListQuery((params) => locationApi.list(params), {
    limit: 20,
    extraParams: { search: debounced.trim().length >= 2 ? debounced.trim() : undefined },
  });

  const items = list.data?.items ?? [];
  const meta = list.data?.meta;

  return (
    <>
      <PageHeader
        title={isCustomer ? 'My sites' : 'Sites & locations'}
        description={
          isCustomer ? 'Your service locations.' : 'All customer sites across the portfolio.'
        }
      />
      <Card>
        <div className="toolbar">
          <Input
            search
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search label, city, postcode"
          />
        </div>
        <ListStates {...list} empty="No locations match.">
          <Table>
            <thead>
              <tr>
                <th>Label</th>
                <th>Customer</th>
                <th>Type</th>
                <th>Status</th>
                <th>City</th>
              </tr>
            </thead>
            <tbody>
              {items.map((l) => (
                <tr key={l.id}>
                  <td>{l.label}</td>
                  <td>{l.customer?.name ?? '—'}</td>
                  <td>{titleCase(l.type)}</td>
                  <td>
                    <Badge tone={statusTone(l.status)}>{titleCase(l.status)}</Badge>
                  </td>
                  <td>{l.city ?? '—'}</td>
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
