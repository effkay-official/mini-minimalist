import { Link, useParams } from 'react-router-dom';

import { useAuth } from '../lib/auth-context.jsx';
import { useApi } from '../lib/hooks.js';
import { customerApi } from '../lib/api-domains.js';
import { formatDate, statusTone, titleCase } from '../lib/format.js';
import { Alert, Badge, Card, Detail, ListStates, PageHeader, Table } from '../components/ui.jsx';

export function CustomerDetailPage() {
  const { id } = useParams();
  useAuth();

  const customer = useApi(() => customerApi.get(id), [id]);

  const data = customer.data;

  if (customer.loading) {
    return (
      <Card>
        <ListStates {...customer} />
      </Card>
    );
  }

  if (customer.error) {
    return (
      <>
        <PageHeader title="Customer" />
        <Alert tone="danger" title="Could not load this customer">
          {customer.error.message}
        </Alert>
      </>
    );
  }

  return (
    <>
      <PageHeader title={data.name} description={`Code ${data.code}`} back="/customers" />

      <div className="row wrap gap-sm">
        <Badge tone={statusTone(data.status)}>{titleCase(data.status)}</Badge>
        <Badge tone="muted">{titleCase(data.type)}</Badge>
      </div>

      <div className="grid grid-2">
        <Card title="Contact">
          <Detail label="Contact" value={data.contactName} />
          <Detail label="Email" value={data.email} />
          <Detail label="Phone" value={data.phone} />
          {data.phoneAlt && <Detail label="Phone (alt)" value={data.phoneAlt} />}
          {data.taxId && <Detail label="Tax ID" value={data.taxId} />}
          {data.referredBy && <Detail label="Referred by" value={data.referredBy} />}
        </Card>

        <Card title="Account">
          <Detail label="Created" value={formatDate(data.createdAt)} />
          <Detail label="Updated" value={formatDate(data.updatedAt)} />
          {data.billingAddress && <Detail label="Billing address" value={data.billingAddress} />}
          {data.notes && <Detail label="Notes" value={data.notes} />}
          <Detail label="Sites" value={data._count?.locations} />
          <Detail label="Jobs" value={data._count?.jobs} />
          <Detail label="Complaints" value={data._count?.complaints} />
          <Detail label="Invoices" value={data._count?.invoices} />
        </Card>
      </div>

      <Card title="Sites">
        {!data.locations?.length ? (
          <p className="muted">No sites yet.</p>
        ) : (
          <Table>
            <thead>
              <tr>
                <th>Label</th>
                <th>Type</th>
                <th>Status</th>
                <th>City</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {data.locations.map((l) => (
                <tr key={l.id}>
                  <td>
                    {l.label}
                    {l.isPrimary && <Badge tone="muted">Primary</Badge>}
                  </td>
                  <td>{titleCase(l.type)}</td>
                  <td>
                    <Badge tone={statusTone(l.status)}>{titleCase(l.status)}</Badge>
                  </td>
                  <td>{l.city ?? '—'}</td>
                  <td>
                    <Link to={`/locations/${l.id}`} className="link">
                      View
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      <Card title="Contracts">
        {!data.contracts?.length ? (
          <p className="muted">No active contracts.</p>
        ) : (
          <Table>
            <thead>
              <tr>
                <th>Code</th>
                <th>Name</th>
                <th>Status</th>
                <th>Period</th>
                <th>Frequency</th>
              </tr>
            </thead>
            <tbody>
              {data.contracts.map((c) => (
                <tr key={c.id}>
                  <td className="mono">{c.code}</td>
                  <td>{c.name}</td>
                  <td>
                    <Badge tone={statusTone(c.status)}>{titleCase(c.status)}</Badge>
                  </td>
                  <td>
                    {c.startDate} – {c.endDate ?? 'open'}
                  </td>
                  <td>{titleCase(c.frequency)}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}
