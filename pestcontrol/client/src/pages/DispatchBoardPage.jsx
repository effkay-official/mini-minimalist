import { useState } from 'react';
import { Link } from 'react-router-dom';

import { useApi } from '../lib/hooks.js';
import { jobApi } from '../lib/api-domains.js';
import { formatDate, formatTime, statusTone, titleCase, toDateInput } from '../lib/format.js';
import { Alert, Badge, Card, EmptyState, PageHeader, SkeletonRows } from '../components/ui.jsx';

/**
 * The dispatch day.
 *
 * One column per technician plus an unassigned tray, because that is the actual
 * decision the dispatcher is making: whose day is this, and what is sitting in
 * the pile nobody owns. Grouping is done by the server, not by reshaping a flat
 * list here - it knows the board statuses and the nulls-first ordering, and a
 * client-side regroup would quietly disagree with it about which jobs belong on
 * the board at all.
 */
export function DispatchBoardPage() {
  const [date, setDate] = useState(toDateInput());
  const [technicianId, setTechnicianId] = useState('');

  const board = useApi(
    () => jobApi.board({ date, technicianId: technicianId || undefined }),
    [date, technicianId],
  );
  const data = board.data;

  return (
    <>
      <PageHeader
        title="Dispatch board"
        description="The day as it stands: who has what, and what nobody has."
        actions={
          <div className="row gap-sm">
            <input
              className="control"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              aria-label="Board date"
            />
          </div>
        }
      />

      <Card>
        <div className="row between wrap gap-sm">
          <div>
            <h2>{formatDate(date)}</h2>
            <div className="sub">
              {board.loading
                ? 'Loading the day...'
                : `${data?.byTechnician.reduce((n, t) => n + t.totals.jobs, 0) ?? 0} scheduled · ${
                    data?.unassigned.length ?? 0
                  } unassigned`}
            </div>
          </div>
          <select
            className="control"
            value={technicianId}
            onChange={(e) => setTechnicianId(e.target.value)}
            aria-label="Filter to one technician"
          >
            <option value="">Everyone</option>
            {(data?.byTechnician ?? []).map((t) => (
              <option key={t.technician.id} value={t.technician.id}>
                {t.technician.name}
              </option>
            ))}
          </select>
        </div>
      </Card>

      {board.error && (
        <Alert tone="danger" title="Could not load the board">
          {board.error.message}
        </Alert>
      )}

      {board.loading && (
        <Card>
          <SkeletonRows rows={5} />
        </Card>
      )}

      {data && (
        <div className="board">
          {data.unassigned.length > 0 && (
            <BoardColumn
              title="Unassigned"
              tone="warning"
              subtitle="Nobody owns these yet. Open one to book a technician."
              jobs={data.unassigned}
            />
          )}

          {data.byTechnician.map((bucket) => (
            <BoardColumn
              key={bucket.technician.id}
              title={bucket.technician.name}
              subtitle={`${bucket.totals.jobs} job${bucket.totals.jobs === 1 ? '' : 's'}`}
              badges={
                <>
                  {bucket.totals.urgent > 0 && (
                    <Badge tone="danger">{bucket.totals.urgent} urgent</Badge>
                  )}
                  {bucket.totals.highPriority > 0 && (
                    <Badge tone="warning">{bucket.totals.highPriority} high</Badge>
                  )}
                </>
              }
              jobs={bucket.jobs}
            />
          ))}

          {data.unassigned.length === 0 && data.byTechnician.length === 0 && (
            <EmptyState
              title="Nothing booked for this day"
              hint="Move to another date, or book a visit from the jobs page."
            />
          )}
        </div>
      )}
    </>
  );
}

function BoardColumn({ title, subtitle, badges, jobs, tone, footer }) {
  return (
    <section className={`board-col ${tone === 'warning' ? 'board-col-warn' : ''}`}>
      <header className="board-col-head">
        <div>
          <h3>{title}</h3>
          {subtitle && <div className="sub">{subtitle}</div>}
        </div>
        <div className="row gap-sm wrap">{badges}</div>
      </header>

      <div className="board-col-body">
        {jobs.length === 0 ? (
          <p className="muted small">Free all day.</p>
        ) : (
          <ul className="board-jobs">
            {jobs.map((job) => (
              <li key={job.id} className="board-job">
                <Link to={`/jobs/${job.id}`} className="board-job-link">
                  <span className="board-job-time">{formatTime(job.scheduledDate)}</span>
                  <span className="board-job-ref mono">{job.reference}</span>
                </Link>
                <div className="board-job-meta">
                  <span className="truncate">
                    {job.customer?.name ?? job.location?.label ?? '—'}
                  </span>
                  <Badge tone={statusTone(job.status)}>{titleCase(job.status)}</Badge>
                  {job.priority === 'URGENT' && <Badge tone="danger">Urgent</Badge>}
                  {job.priority === 'HIGH' && <Badge tone="warning">High</Badge>}
                </div>
                {job.serviceActivity?.name && (
                  <div className="muted small truncate">{job.serviceActivity.name}</div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      {footer && <footer className="board-col-foot">{footer}</footer>}
    </section>
  );
}
