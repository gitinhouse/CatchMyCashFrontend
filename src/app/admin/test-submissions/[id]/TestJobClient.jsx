'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowLeft,
  Ban,
  CheckCircle2,
  Clock,
  Copy,
  Eye,
  Play,
  RefreshCcw,
  RotateCcw,
  Send,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { adminFetch } from '../../_lib/api';
import { formatDateTime, humanize, relativeTime } from '../../_lib/format';
import { PageHeader } from '../../_components/AdminShell';
import {
  Badge,
  Button,
  CaseLink,
  DetailSkeleton,
  EmptyState,
  ErrorState,
  Field,
  Mono,
  Panel,
  Table,
  Td,
  Th,
  Toast,
  Tr,
} from '../../_components/ui';
import Modal, { ConfirmDialog } from '../../resources/_components/Modal';
import { AUTOMATION_DOC_TYPES } from '../../../lib/automationDocuments';
import {
  JobStatusBadge,
  OPEN_JOB_STATUSES,
  ResultBar,
  ResultLegend,
  RunStatusBadge,
  StatTile,
  countsInWords,
  formatDuration,
  percent,
} from '../testUi';

const RUN_STATUS_KEYS = [
  'total',
  'queued',
  'sending',
  'awaiting',
  'processing',
  'passed',
  'partial',
  'failed',
  'error',
  'timed_out',
  'cancelled',
];

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

const SIMULATION_ACK = {
  pending: { tone: 'info', label: 'Waiting for the first answer' },
  confirmed: { tone: 'success', label: 'Confirmed by the automation' },
  missing: { tone: 'danger', label: 'Not confirmed by the automation' },
  overridden: { tone: 'warning', label: 'Not confirmed; continued by an admin' },
  not_required: { tone: 'muted', label: 'Not checked for this job' },
};

export default function TestJobClient({ jobId }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [openRun, setOpenRun] = useState(null);
  const [confirm, setConfirm] = useState(null); // 'cancel' | 'resume'
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState(null);

  const load = useCallback(async () => {
    try {
      const result = await adminFetch(`/api/admin/test-submissions/${jobId}`);
      setData(result.data);
      setError(null);
    } catch (err) {
      setError(err.message);
    }
  }, [jobId]);

  useEffect(() => {
    load();
  }, [load]);

  const job = data?.job;
  const live = !!job && (OPEN_JOB_STATUSES.includes(job.status) || data.runs.some((run) => !run.final));
  useEffect(() => {
    if (!live) return undefined;
    const timer = setInterval(load, job?.status === 'paused' ? 10000 : 4000);
    return () => clearInterval(timer);
  }, [live, load, job?.status]);

  const notify = (message, type = 'success') => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 5000);
  };

  const act = async (action) => {
    setBusy(true);
    try {
      await adminFetch(`/api/admin/test-submissions/${jobId}`, {
        method: 'PATCH',
        body: JSON.stringify({ action, confirm_simulation: action === 'resume' }),
      });
      notify(action === 'cancel' ? 'Job cancelled. Submissions already sent keep reporting.' : 'Job resumed');
      setConfirm(null);
      await load();
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  // Each claim's runs counted by status, in the job's own shape, so the same
  // bar and wording describe them.
  const byClaim = useMemo(() => {
    if (!data) return [];
    const groups = new Map();
    for (const run of data.runs) {
      const key = run.source.case_id || run.source.case_number;
      const group = groups.get(key) || {
        case_id: run.source.case_id,
        case_number: run.source.case_number,
        counts: Object.fromEntries(RUN_STATUS_KEYS.map((status) => [status, 0])),
      };
      group.counts.total += 1;
      if (run.status in group.counts) group.counts[run.status] += 1;
      groups.set(key, group);
    }
    return [...groups.values()];
  }, [data]);

  if (!data && !error) return <DetailSkeleton label="Loading test job…" />;
  if (error && !data) {
    return (
      <>
        <BackLink />
        <ErrorState message={error} onRetry={load} />
      </>
    );
  }

  const c = job.counts;
  const failedCount = c.failed + c.partial;
  const noResult = c.error + c.timed_out;
  const t = data.metrics.timings;
  const ack = SIMULATION_ACK[job.simulation_ack] || SIMULATION_ACK.pending;
  const canCancel = OPEN_JOB_STATUSES.includes(job.status);

  return (
    <>
      <PageHeader
        breadcrumb={<BackLink />}
        title={`Test job ${job.job_number}`}
        description={`${job.mode === 'single' ? 'Single submission' : `Bulk run of ${job.requested_count}`} · started ${relativeTime(job.created_at)}${
          job.started_by ? ` by ${job.started_by}` : ''
        }`}
        actions={
          <>
            <JobStatusBadge status={job.status} />
            <Button icon={RefreshCcw} onClick={load}>
              Refresh
            </Button>
            {job.status === 'paused' && (
              <Button variant="primary" icon={Play} onClick={() => setConfirm('resume')}>
                Continue
              </Button>
            )}
            {canCancel && (
              <Button variant="danger" icon={Ban} onClick={() => setConfirm('cancel')}>
                Cancel job
              </Button>
            )}
            <Link
              href={`/admin/test-submissions?again=${job._id}`}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-sm font-semibold rounded-lg border border-[#E8E6E3] bg-white text-[#4A4A4A] hover:bg-[#F7F5F2] hover:text-[#0A0A0A]"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Run again
            </Link>
          </>
        }
      />

      {job.status === 'paused' && (
        <Banner tone="warning" icon={AlertTriangle} title="Sending is paused">
          <p>{job.pause_reason}</p>
          <p className="mt-1">
            Open the submission below and check the automation. Continue only once you are sure
            it stopped before the final Submit; otherwise cancel the job.
          </p>
        </Banner>
      )}
      {job.status !== 'paused' && job.simulation_ack === 'missing' && (
        <Banner tone="danger" icon={ShieldAlert} title="Simulation mode was not confirmed">
          <p>{job.pause_reason || 'The automation did not say it ran these submissions in simulation mode.'}</p>
        </Banner>
      )}
      {data.metrics.filing_suspected > 0 && (
        <Banner tone="danger" icon={ShieldAlert} title="The automation reported a filed claim">
          <p>
            {data.metrics.filing_suspected}{' '}
            {data.metrics.filing_suspected === 1 ? 'submission was' : 'submissions were'} reported
            with a claim number or as submitted. A simulated run must stop before the final
            Submit — check with the state&apos;s portal that nothing was filed.
          </p>
        </Banner>
      )}
      {job.resumed_at && (
        <p className="mb-4 text-xs text-[#888888]">
          Continued by {job.resumed_by || 'an admin'} {relativeTime(job.resumed_at)}, after:{' '}
          {job.pause_reason}
        </p>
      )}

      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3 mb-4">
        <StatTile
          icon={Send}
          label="Sent"
          value={`${job.sent_count} of ${c.total}`}
          hint={c.queued ? `${c.queued} still queued` : c.cancelled ? `${c.cancelled} cancelled` : 'All sent'}
        />
        <StatTile
          icon={CheckCircle2}
          iconClassName="text-[#00A67A]"
          label="Passed"
          value={c.passed}
          hint="All properties passed"
        />
        <StatTile
          icon={XCircle}
          iconClassName="text-[#B11912]"
          label="Failed"
          value={failedCount}
          hint={c.partial ? `${c.partial} partly passed` : 'Reported as failed'}
        />
        <StatTile
          icon={AlertTriangle}
          iconClassName="text-[#F18A59]"
          label="No result"
          value={noResult}
          hint={noResult ? `${c.error} no answer · ${c.timed_out} timed out` : 'Unreachable or timed out'}
        />
        <StatTile
          icon={ShieldCheck}
          label="Pass rate"
          value={percent(job.pass_rate)}
          hint={job.finished_count ? `of ${job.finished_count} finished` : 'None finished yet'}
        />
        <StatTile
          icon={Clock}
          label="Median time"
          value={formatDuration(t.median_ms)}
          hint={t.count ? `avg ${formatDuration(t.average_ms)} · slowest ${formatDuration(t.slowest_ms)}` : 'Sent to final result'}
        />
      </div>

      <div className="bg-white border border-[#E8E6E3] rounded-xl shadow-sm px-5 py-4 mb-6">
        <ResultBar counts={c} height={10} />
        <ResultLegend className="mt-3" />
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] gap-6 mb-6">
        <Panel
          title="Submissions"
          subtitle="In the order sent. Open one for what was sent, the answer and every report."
          bodyClassName="p-0"
        >
          {data.runs.length === 0 ? (
            <EmptyState title="No submissions" />
          ) : (
            <>
              <div className="hidden md:block">
                <Table>
                  <thead>
                    <tr>
                      <Th>#</Th>
                      <Th>Claim</Th>
                      <Th>Status</Th>
                      <Th>Latest</Th>
                      <Th>Time</Th>
                      <Th align="right">
                        <span className="sr-only">Details</span>
                      </Th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.runs.map((run) => (
                      <Tr key={run._id}>
                        <Td className="tabular-nums text-[#888888]">{run.sequence}</Td>
                        <Td className="whitespace-nowrap">
                          {run.source.case_id ? (
                            <CaseLink id={run.source.case_id}>{run.source.case_number}</CaseLink>
                          ) : (
                            <Mono>{run.source.case_number}</Mono>
                          )}
                          <p className="text-[11px] text-[#888888] mt-0.5">
                            {plural(run.property_count, 'property', 'properties')}
                            {run.sent_at ? ` · ${plural(run.document_count, 'document', 'documents')}` : ''}
                          </p>
                        </Td>
                        <Td>
                          <div className="flex flex-col items-start gap-1">
                            <RunStatusBadge status={run.status} />
                            <RunFlags run={run} />
                          </div>
                        </Td>
                        <Td className="max-w-[340px]">
                          {run.last_stage && (
                            <p className="text-[11px] font-semibold uppercase tracking-wide text-[#888888]">
                              {humanize(run.last_stage)}
                            </p>
                          )}
                          <p className="text-xs text-[#4A4A4A] line-clamp-2">{run.message || '—'}</p>
                        </Td>
                        <Td className="whitespace-nowrap text-xs">
                          <span className="tabular-nums">{run.final ? formatDuration(run.duration_ms) : '—'}</span>
                          <p className="text-[11px] text-[#B4B0AA]">
                            {run.sent_at ? relativeTime(run.sent_at) : 'Not sent'}
                          </p>
                        </Td>
                        <Td align="right">
                          <Button size="sm" icon={Eye} onClick={() => setOpenRun(run._id)}>
                            View
                          </Button>
                        </Td>
                      </Tr>
                    ))}
                  </tbody>
                </Table>
              </div>

              <ul className="md:hidden divide-y divide-[#F0EEEB]">
                {data.runs.map((run) => (
                  <li key={run._id} className="px-4 py-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-xs text-[#888888]">
                          #{run.sequence} · <Mono className="text-[12px] text-[#4A4A4A]">{run.source.case_number}</Mono>
                        </p>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          <RunStatusBadge status={run.status} />
                          <RunFlags run={run} />
                        </div>
                      </div>
                      <Button size="sm" icon={Eye} onClick={() => setOpenRun(run._id)}>
                        View
                      </Button>
                    </div>
                    {run.message && <p className="text-xs text-[#4A4A4A] mt-2 line-clamp-3">{run.message}</p>}
                    <p className="text-[11px] text-[#888888] mt-1">
                      {run.final ? formatDuration(run.duration_ms) : 'Waiting'}
                      {run.sent_at ? ` · sent ${relativeTime(run.sent_at)}` : ''}
                    </p>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Panel>

        <div className="space-y-6">
          <Panel title="Settings">
            <dl className="grid grid-cols-1 gap-4">
              <Field label="Simulation mode">
                <Badge tone={ack.tone}>{ack.label}</Badge>
                {job.sent_count > 0 && (
                  <span className="block text-[11px] text-[#888888] mt-1">
                    {data.metrics.simulation_confirmed} of {plural(job.sent_count, 'sent submission', 'sent submissions')}{' '}
                    reported running simulated
                  </span>
                )}
              </Field>
              <Field label="Claims used">
                <span className="flex flex-wrap gap-x-3 gap-y-1">
                  {byClaim.map((group) =>
                    group.case_id ? (
                      <CaseLink key={group.case_number} id={group.case_id}>
                        {group.case_number}
                      </CaseLink>
                    ) : (
                      <Mono key={group.case_number}>{group.case_number}</Mono>
                    ),
                  )}
                </span>
              </Field>
              <Field label="Pace">
                {job.options.concurrency === 1 ? 'One at a time' : `Up to ${job.options.concurrency} at once`}
                {job.options.delay_seconds ? `, ${job.options.delay_seconds} s apart` : ''}
              </Field>
              <Field label="Documents">
                {job.options.include_documents ? 'Uploaded with each submission' : 'Not sent'}
              </Field>
              <Field label="Final report awaited for">{job.options.result_timeout_minutes} minutes</Field>
              <Field label="Sent to" mono>
                {job.automation_host || null}
              </Field>
              <Field label="Reports to" mono>
                {job.notify_url || null}
              </Field>
              {job.notes && <Field label="Notes">{job.notes}</Field>}
              <Field label="Started">{formatDateTime(job.started_at || job.created_at)}</Field>
              {job.finished_at && <Field label="Finished">{formatDateTime(job.finished_at)}</Field>}
              {job.cancelled_at && (
                <Field label="Cancelled">
                  {formatDateTime(job.cancelled_at)}
                  {job.cancelled_by ? ` by ${job.cancelled_by}` : ''}
                </Field>
              )}
            </dl>
          </Panel>

          {byClaim.length > 1 && (
            <Panel title="By claim" subtitle="The same submissions, split by the claim they came from.">
              <ul className="space-y-4">
                {byClaim.map((group) => (
                  <li key={group.case_number}>
                    <div className="flex items-baseline justify-between gap-3">
                      {group.case_id ? (
                        <CaseLink id={group.case_id}>{group.case_number}</CaseLink>
                      ) : (
                        <Mono>{group.case_number}</Mono>
                      )}
                      <span className="text-xs text-[#888888] tabular-nums whitespace-nowrap">
                        {plural(group.counts.total, 'submission', 'submissions')}
                      </span>
                    </div>
                    <ResultBar counts={group.counts} height={6} className="mt-2" />
                    <p className="text-[11px] text-[#4A4A4A] mt-1.5">{countsInWords(group.counts)}</p>
                  </li>
                ))}
              </ul>
            </Panel>
          )}
        </div>
      </div>

      {openRun && <RunDetail runId={openRun} onClose={() => setOpenRun(null)} />}

      <ConfirmDialog
        open={confirm === 'cancel'}
        title={`Cancel test job ${job.job_number}?`}
        message="Submissions not yet sent are dropped. Those already with the automation keep reporting here."
        confirmLabel="Cancel job"
        danger
        busy={busy}
        onConfirm={() => act('cancel')}
        onCancel={() => setConfirm(null)}
      />
      <ConfirmDialog
        open={confirm === 'resume'}
        title="Continue sending?"
        message="Only continue if you have checked that simulation mode is on and that the paused submission stopped before the final Submit. The remaining submissions go out straight away."
        confirmLabel="Simulation is on — continue"
        busy={busy}
        onConfirm={() => act('resume')}
        onCancel={() => setConfirm(null)}
      />
      <Toast toast={toast} onDismiss={() => setToast(null)} />
    </>
  );
}

function BackLink() {
  return (
    <Link
      href="/admin/test-submissions"
      className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#888888] hover:text-[#E1261C]"
    >
      <ArrowLeft className="w-3.5 h-3.5" />
      Back to test submissions
    </Link>
  );
}

const BANNER_TONES = {
  warning: 'border-[#F3DFB4] bg-[#FFF4E0] text-[#6B4600] [&_svg]:text-[#9A6400]',
  danger: 'border-[#F5C6C1] bg-[#FCE9E7] text-[#8F130E] [&_svg]:text-[#B11912]',
};

function Banner({ tone, icon: Icon, title, children }) {
  return (
    <div role="alert" className={`mb-4 rounded-xl border px-4 py-3 flex gap-3 ${BANNER_TONES[tone]}`}>
      <Icon aria-hidden="true" className="w-4 h-4 mt-0.5 shrink-0" />
      <div className="text-xs leading-relaxed min-w-0">
        <p className="font-semibold text-sm mb-0.5">{title}</p>
        {children}
      </div>
    </div>
  );
}

/**
 * What needs a second look about a run. In the list only exceptions show; the
 * detail also says when the automation confirmed simulation.
 */
function RunFlags({ run, detailed = false }) {
  // A run the automation went through without saying it was simulated is the
  // case that matters; a refusal or an error page never got that far.
  const unconfirmed = run.simulation_confirmed !== true && ['passed', 'partial'].includes(run.status);
  const missing = run.missing_document_count || 0;
  return (
    <span className="flex flex-wrap gap-1">
      {detailed && run.simulation_confirmed === true && (
        <Badge tone="neutral" icon={ShieldCheck}>
          Simulated
        </Badge>
      )}
      {unconfirmed && (
        <Badge tone="warning" icon={ShieldAlert}>
          Simulation not confirmed
        </Badge>
      )}
      {run.filing_suspected && (
        <Badge tone="danger" icon={ShieldAlert}>
          Possibly filed
        </Badge>
      )}
      {missing > 0 && (
        <Badge tone="warning">{plural(missing, 'document', 'documents')} not sent</Badge>
      )}
    </span>
  );
}

const SOURCE_LABELS = {
  system: 'This app',
  response: 'Answer',
  notify: 'Report',
  webhook: 'Report (webhook)',
};

const OUTCOME_TONES = { passed: 'success', failed: 'danger', partial: 'warning', progress: 'info' };

/** One submission in full: what was sent, the answer, every report. */
function RunDetail({ runId, onClose }) {
  const [run, setRun] = useState(null);
  const [error, setError] = useState(null);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    try {
      const result = await adminFetch(`/api/admin/test-submissions/runs/${runId}`);
      setRun(result.data);
      setError(null);
    } catch (err) {
      setError(err.message);
    }
  }, [runId]);

  useEffect(() => {
    load();
  }, [load]);

  const live = run && !run.final;
  useEffect(() => {
    if (!live) return undefined;
    const timer = setInterval(load, 4000);
    return () => clearInterval(timer);
  }, [live, load]);

  const copyRunId = async () => {
    try {
      await navigator.clipboard.writeText(run.run_id);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard unavailable: the id is selectable */
    }
  };

  const events = run ? [...run.events].reverse() : [];

  return (
    <Modal
      open
      onClose={onClose}
      width="max-w-3xl"
      title={run ? `Submission #${run.sequence} · ${run.source.case_number}` : 'Submission'}
    >
      <div className="max-h-[70vh] overflow-y-auto -mx-5 px-5">
        {!run && !error ? (
          <DetailSkeleton label="Loading submission…" />
        ) : error && !run ? (
          <ErrorState message={error} onRetry={load} />
        ) : (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center gap-2">
              <RunStatusBadge status={run.status} />
              <RunFlags run={run} detailed />
            </div>
            {run.message && <p className="text-sm text-[#0A0A0A]">{run.message}</p>}

            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Field label="Test run ID" mono>
                <span className="inline-flex items-center gap-2 break-all">
                  {run.run_id}
                  <button
                    type="button"
                    onClick={copyRunId}
                    className="text-[#888888] hover:text-[#E1261C]"
                    aria-label="Copy test run ID"
                  >
                    <Copy className="w-3.5 h-3.5" />
                  </button>
                  {copied && <span className="text-[11px] text-[#00785A] font-sans">Copied</span>}
                </span>
              </Field>
              <Field label="Automation task" mono>
                {run.automation_task_id || null}
              </Field>
              <Field label="Sent">{run.sent_at ? formatDateTime(run.sent_at) : 'Not sent'}</Field>
              <Field label="Answered">
                {run.answered_at
                  ? `${formatDateTime(run.answered_at)} · HTTP ${run.response.http_status} after ${formatDuration(run.response.duration_ms)}`
                  : null}
              </Field>
              <Field label="Final result">
                {run.completed_at ? `${formatDateTime(run.completed_at)} · ${formatDuration(run.duration_ms)} in all` : null}
              </Field>
              <Field label="Simulation mode">
                {run.simulation_confirmed === true ? 'Confirmed by the automation' : 'Not confirmed'}
              </Field>
            </dl>

            {run.results.length > 0 && (
              <section>
                <h3 className="text-xs font-semibold text-[#4A4A4A] mb-2">Properties</h3>
                <div className="rounded-lg border border-[#E8E6E3] overflow-hidden">
                  <Table>
                    <thead>
                      <tr>
                        <Th>Property</Th>
                        <Th>Result</Th>
                        <Th>Detail</Th>
                      </tr>
                    </thead>
                    <tbody>
                      {run.results.map((result, index) => (
                        <Tr key={`${result.property_id}-${index}`}>
                          <Td>
                            <Mono className="text-[12px]">{result.property_id || '—'}</Mono>
                          </Td>
                          <Td>
                            <Badge tone={OUTCOME_TONES[result.outcome] || 'muted'}>
                              {result.outcome === 'pending' ? 'Pending' : humanize(result.outcome)}
                            </Badge>
                          </Td>
                          <Td className="text-xs">
                            {result.claim_id && (
                              <span className="block">
                                Claim <Mono className="text-[12px]">{result.claim_id}</Mono>
                              </span>
                            )}
                            {result.message || (result.claim_id ? null : '—')}
                          </Td>
                        </Tr>
                      ))}
                    </tbody>
                  </Table>
                </div>
              </section>
            )}

            {(run.documents.length > 0 || run.missing_documents.length > 0) && (
              <section>
                <h3 className="text-xs font-semibold text-[#4A4A4A] mb-2">Documents</h3>
                <ul className="text-xs text-[#4A4A4A] space-y-1.5">
                  {run.documents.map((doc) => (
                    <li key={doc.key} className="flex gap-2">
                      <CheckCircle2 aria-hidden="true" className="w-3.5 h-3.5 mt-px shrink-0 text-[#00A67A]" />
                      <span className="min-w-0">
                        {doc.type} <span className="text-[#888888]">· {doc.filename} · sent</span>
                      </span>
                    </li>
                  ))}
                  {run.missing_documents.map((doc) => (
                    <li key={doc.key} className="flex gap-2">
                      <AlertTriangle aria-hidden="true" className="w-3.5 h-3.5 mt-px shrink-0 text-[#C27A00]" />
                      <span className="min-w-0">
                        {doc.type || AUTOMATION_DOC_TYPES[doc.key] || humanize(doc.key)}{' '}
                        <span className="text-[#9A6400]">· not sent: {doc.reason}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <section>
              <h3 className="text-xs font-semibold text-[#4A4A4A] mb-2">
                Timeline <span className="font-normal text-[#888888]">· newest first</span>
              </h3>
              <ol className="space-y-2">
                {events.map((event, index) => (
                  <li key={`${event.at}-${index}`} className="rounded-lg border border-[#F0EEEB] bg-[#FCFBFA] px-3 py-2">
                    <div className="flex flex-wrap items-center gap-2 text-[11px]">
                      <span className="text-[#888888] tabular-nums">{formatDateTime(event.at)}</span>
                      <Badge tone="neutral">{SOURCE_LABELS[event.source] || event.source}</Badge>
                      {event.outcome && event.outcome !== 'progress' && (
                        <Badge tone={OUTCOME_TONES[event.outcome] || 'muted'}>{humanize(event.outcome)}</Badge>
                      )}
                      {event.status && <Mono className="text-[11px] text-[#4A4A4A]">{event.status}</Mono>}
                      {event.stage && (
                        <span className="font-semibold uppercase tracking-wide text-[#888888]">{humanize(event.stage)}</span>
                      )}
                    </div>
                    {event.message && <p className="text-xs text-[#0A0A0A] mt-1">{event.message}</p>}
                    {(event.property_id || event.error_type || event.error_code) && (
                      <p className="text-[11px] text-[#888888] mt-0.5">
                        {event.property_id && `Property ${event.property_id}`}
                        {event.claim_id && ` · claim ${event.claim_id}`}
                        {event.error_type && ` · ${humanize(event.error_type)}`}
                        {event.error_code && ` · ${event.error_code}`}
                      </p>
                    )}
                    {event.data && (
                      <details className="mt-1">
                        <summary className="cursor-pointer text-[11px] font-semibold text-[#888888] hover:text-[#0A0A0A]">
                          As sent
                        </summary>
                        <pre className="mt-1 max-h-60 overflow-auto rounded bg-white border border-[#E8E6E3] p-2 text-[11px] leading-snug whitespace-pre-wrap break-all">
                          {event.data}
                        </pre>
                      </details>
                    )}
                  </li>
                ))}
              </ol>
            </section>

            {run.request && (
              <details>
                <summary className="cursor-pointer text-xs font-semibold text-[#4A4A4A] hover:text-[#0A0A0A]">
                  Request sent to the automation{' '}
                  <span className="font-normal text-[#888888]">(SSN masked, document links shortened)</span>
                </summary>
                <pre className="mt-2 max-h-80 overflow-auto rounded-lg bg-[#FCFBFA] border border-[#E8E6E3] p-3 text-[11px] leading-snug whitespace-pre-wrap break-all">
                  {JSON.stringify(run.request, null, 2)}
                </pre>
              </details>
            )}
            {run.response.body && (
              <details>
                <summary className="cursor-pointer text-xs font-semibold text-[#4A4A4A] hover:text-[#0A0A0A]">
                  Answer from the automation
                </summary>
                <pre className="mt-2 max-h-80 overflow-auto rounded-lg bg-[#FCFBFA] border border-[#E8E6E3] p-3 text-[11px] leading-snug whitespace-pre-wrap break-all">
                  {run.response.body}
                </pre>
              </details>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
