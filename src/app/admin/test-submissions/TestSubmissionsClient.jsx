'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  AlertTriangle,
  FlaskConical,
  Play,
  RefreshCcw,
  ShieldCheck,
} from 'lucide-react';
import { adminFetch, buildQuery } from '../_lib/api';
import { formatDate, money, relativeTime } from '../_lib/format';
import { PageHeader } from '../_components/AdminShell';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  ListSkeleton,
  Mono,
  Pagination,
  Panel,
  Select,
  TextInput,
  Toast,
} from '../_components/ui';
import {
  JobStatusBadge,
  OPEN_JOB_STATUSES,
  RUN_STATUS,
  ResultBar,
  ResultLegend,
  countsInWords,
  percent,
} from './testUi';

const DELAYS = [0, 5, 15, 30, 60, 120];
const TIMEOUTS = [15, 30, 60, 120, 240];

export default function TestSubmissionsClient() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const againId = searchParams.get('again');

  const [claims, setClaims] = useState(null);
  const [claimsError, setClaimsError] = useState(null);
  const [automation, setAutomation] = useState(null);

  const [jobs, setJobs] = useState(null);
  const [jobsError, setJobsError] = useState(null);
  const [page, setPage] = useState(1);

  const [mode, setMode] = useState('single');
  const [singleId, setSingleId] = useState('');
  const [selected, setSelected] = useState([]);
  const [count, setCount] = useState('10');
  const [concurrency, setConcurrency] = useState(1);
  const [delay, setDelay] = useState(5);
  const [includeDocuments, setIncludeDocuments] = useState(true);
  const [requireAck, setRequireAck] = useState(true);
  const [resultTimeout, setResultTimeout] = useState(30);
  const [notes, setNotes] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [starting, setStarting] = useState(false);
  const [formError, setFormError] = useState(null);
  const [toast, setToast] = useState(null);

  const loadClaims = useCallback(async () => {
    setClaimsError(null);
    try {
      const result = await adminFetch('/api/admin/test-submissions/claims');
      setClaims(result.data);
      setAutomation(result.automation);
    } catch (err) {
      setClaimsError(err.message);
    }
  }, []);

  const loadJobs = useCallback(async () => {
    try {
      setJobs(await adminFetch(`/api/admin/test-submissions${buildQuery({ page, limit: 20 })}`));
      setJobsError(null);
    } catch (err) {
      setJobsError(err.message);
    }
  }, [page]);

  useEffect(() => {
    loadClaims();
  }, [loadClaims]);

  useEffect(() => {
    loadJobs();
  }, [loadJobs]);

  // Keep the list moving while any job is still open.
  const anyOpen = !!jobs?.data?.some((job) => OPEN_JOB_STATUSES.includes(job.status));
  useEffect(() => {
    if (!anyOpen) return undefined;
    const timer = setInterval(loadJobs, 4000);
    return () => clearInterval(timer);
  }, [anyOpen, loadJobs]);

  const ready = useMemo(() => (claims || []).filter((claim) => claim.ready), [claims]);

  // Sensible starting choices once the claims arrive: the newest ready claim
  // for a single test, every ready claim for a batch.
  useEffect(() => {
    if (!claims || againId) return;
    setSingleId((current) => current || ready[0]?._id || '');
    setSelected((current) => (current.length ? current : ready.map((claim) => claim._id)));
  }, [claims, ready, againId]);

  // "Run again" from a job page: start from that job's settings.
  useEffect(() => {
    if (!againId || !claims) return;
    let cancelled = false;
    adminFetch(`/api/admin/test-submissions/${againId}`)
      .then(({ data }) => {
        if (cancelled) return;
        const job = data.job;
        const usable = job.source_case_ids.filter((id) => ready.some((claim) => claim._id === id));
        setMode(job.mode);
        if (job.mode === 'single') setSingleId(usable[0] || ready[0]?._id || '');
        setSelected(usable.length ? usable : ready.map((claim) => claim._id));
        setCount(String(job.requested_count));
        setConcurrency(job.options.concurrency);
        setDelay(job.options.delay_seconds);
        setIncludeDocuments(job.options.include_documents);
        setRequireAck(job.options.require_simulation_ack);
        setResultTimeout(job.options.result_timeout_minutes);
        setNotes(job.notes ? `Again: ${job.notes}`.slice(0, 200) : `Again: ${job.job_number}`);
        setConfirmed(false);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [againId, claims, ready]);

  const activeJob = jobs?.data?.find((job) => ['queued', 'running', 'paused'].includes(job.status));
  const caseIds = mode === 'single' ? (singleId ? [singleId] : []) : selected;
  const runCount = mode === 'single' ? 1 : Number(count);
  const maxRuns = jobs?.limits?.max_runs || 100;
  const maxConcurrency = jobs?.limits?.max_concurrency || 5;
  const countValid = Number.isInteger(runCount) && runCount >= 1 && runCount <= maxRuns;
  const configured = automation ? automation.configured : jobs?.automation?.configured;
  const canStart =
    !starting && !activeJob && configured !== false && confirmed && caseIds.length > 0 && countValid;

  const notify = (message, type = 'success') => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 5000);
  };

  const start = async () => {
    setFormError(null);
    setStarting(true);
    try {
      const { data } = await adminFetch('/api/admin/test-submissions', {
        method: 'POST',
        body: JSON.stringify({
          mode,
          case_ids: caseIds,
          count: runCount,
          concurrency,
          delay_seconds: delay,
          include_documents: includeDocuments,
          require_simulation_ack: requireAck,
          result_timeout_minutes: resultTimeout,
          notes,
          confirm_simulation: confirmed,
        }),
      });
      notify(`Started test job ${data.job_number}`);
      router.push(`/admin/test-submissions/${data._id}`);
    } catch (err) {
      setFormError(err.message);
      setStarting(false);
    }
  };

  const toggle = (id) =>
    setSelected((current) =>
      current.includes(id) ? current.filter((value) => value !== id) : [...current, id],
    );

  const summary =
    mode === 'single'
      ? 'Sends one submission.'
      : countValid && caseIds.length
        ? `Sends ${runCount} ${runCount === 1 ? 'submission' : 'submissions'} from ${caseIds.length} ${
            caseIds.length === 1 ? 'claim' : 'claims, in rotation'
          }, ${concurrency === 1 ? 'one at a time' : `up to ${concurrency} at once`}${
            delay ? `, ${delay} s apart` : ''
          }.`
        : '';

  return (
    <>
      <PageHeader
        title="Test submissions"
        description={`Replay real ${jobs?.claimant_name || 'John Doe'} claims through the claim automation in simulation mode, and track every result.`}
        actions={
          <Button
            icon={RefreshCcw}
            onClick={() => {
              loadClaims();
              loadJobs();
            }}
          >
            Refresh
          </Button>
        }
      />

      <div className="mb-4 rounded-xl border border-[#C6D8F2] bg-[#EAF1FC] px-4 py-3 flex gap-3">
        <ShieldCheck aria-hidden="true" className="w-4 h-4 mt-0.5 shrink-0 text-[#1B4F9C]" />
        <div className="text-xs text-[#1B3A6B] leading-relaxed min-w-0">
          <p>
            Every test is sent with <Mono className="text-[12px]">simulation: true</Mono> and a{' '}
            <Mono className="text-[12px]">test_run_id</Mono>. The automation must stop before
            the final Submit. Its reports are recorded here only: no claimant is emailed and no
            case is changed.
          </p>
          {(automation?.host || jobs?.automation?.host) && (
            <p className="mt-1">
              Sends to <Mono className="text-[12px]">{automation?.host || jobs?.automation?.host}</Mono>
              {automation?.notify_url && (
                <>
                  {' '}· reports to{' '}
                  <Mono className="text-[12px] break-all">{automation.notify_url}</Mono>
                </>
              )}
            </p>
          )}
        </div>
      </div>

      {configured === false && (
        <div role="alert" className="mb-4 rounded-xl border border-[#F5C6C1] bg-[#FCE9E7] px-4 py-3 flex gap-3">
          <AlertTriangle aria-hidden="true" className="w-4 h-4 mt-0.5 shrink-0 text-[#B11912]" />
          <p className="text-xs text-[#8F130E]">
            No automation address is configured. Set <Mono className="text-[12px]">EXTENSION_URL</Mono>{' '}
            (or <Mono className="text-[12px]">TEST_SUBMISSION_AUTOMATION_URL</Mono>) on the server.
          </p>
        </div>
      )}

      <Panel
        title="Start a test"
        subtitle="Choose the claims, how many submissions to send, and how fast."
        className="mb-6"
      >
        <div
          role="radiogroup"
          aria-label="Kind of test"
          className="inline-flex rounded-lg border border-[#E8E6E3] bg-[#F7F5F2] p-1 mb-5"
        >
          {[
            { value: 'single', label: 'Single submission' },
            { value: 'bulk', label: 'Bulk run' },
          ].map((option) => (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={mode === option.value}
              onClick={() => setMode(option.value)}
              className={`px-3.5 py-1.5 text-sm font-semibold rounded-md transition-colors ${
                mode === option.value
                  ? 'bg-white text-[#0A0A0A] shadow-sm'
                  : 'text-[#4A4A4A] hover:text-[#0A0A0A]'
              }`}
            >
              {option.label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] gap-6">
          <ClaimPicker
            claims={claims}
            error={claimsError}
            onRetry={loadClaims}
            mode={mode}
            singleId={singleId}
            onPickSingle={setSingleId}
            selected={selected}
            onToggle={toggle}
            onSelectAll={() => setSelected(ready.map((claim) => claim._id))}
            onSelectNone={() => setSelected([])}
            claimantName={jobs?.claimant_name || 'John Doe'}
          />

          <div className="space-y-4">
            {mode === 'bulk' && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <TextInput
                  label="Submissions"
                  type="number"
                  min={1}
                  max={maxRuns}
                  inputMode="numeric"
                  value={count}
                  onChange={(e) => setCount(e.target.value)}
                  hint={`1 to ${maxRuns}`}
                />
                <Select
                  label="At once"
                  value={concurrency}
                  onChange={(e) => setConcurrency(Number(e.target.value))}
                  options={Array.from({ length: maxConcurrency }, (_, i) => ({
                    value: i + 1,
                    label: i === 0 ? '1 (one at a time)' : String(i + 1),
                  }))}
                />
                <Select
                  label="Pause between"
                  value={delay}
                  onChange={(e) => setDelay(Number(e.target.value))}
                  options={DELAYS.map((s) => ({ value: s, label: s ? `${s} seconds` : 'No pause' }))}
                />
              </div>
            )}

            <Select
              label="Wait for the automation's final report"
              value={resultTimeout}
              onChange={(e) => setResultTimeout(Number(e.target.value))}
              options={TIMEOUTS.map((m) => ({
                value: m,
                label: m < 60 ? `Up to ${m} minutes` : `Up to ${m / 60} ${m === 60 ? 'hour' : 'hours'}`,
              }))}
            />

            <div className="space-y-2.5">
              <Check
                checked={includeDocuments}
                onChange={setIncludeDocuments}
                label="Upload the claim's documents"
                hint="Sends its stored documents as documents_to_upload, with enable_document_upload on."
              />
              <Check
                checked={requireAck}
                onChange={setRequireAck}
                label="Hold the batch until the automation confirms simulation mode"
                hint="The first submission goes alone; if its answer lacks simulation: true, the job pauses."
              />
            </div>

            <TextInput
              label="Notes (optional)"
              placeholder="e.g. after the upload-step fix"
              maxLength={200}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />

            <div className="rounded-lg border border-[#F3DFB4] bg-[#FFF8EC] px-3 py-2.5">
              <Check
                checked={confirmed}
                onChange={setConfirmed}
                label="Simulation mode is switched on in the Windows automation"
                hint="With it off, the automation would file real claims with the state."
              />
            </div>

            {activeJob && (
              <p className="text-xs text-[#9A6400]">
                Test job{' '}
                <Link
                  href={`/admin/test-submissions/${activeJob._id}`}
                  className="font-semibold underline hover:text-[#B11912]"
                >
                  {activeJob.job_number}
                </Link>{' '}
                is still {activeJob.status === 'paused' ? 'paused' : 'sending'}. Let it finish or
                cancel it before starting another.
              </p>
            )}
            {formError && (
              <p role="alert" className="text-xs font-medium text-[#B11912]">
                {formError}
              </p>
            )}

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <Button
                variant="primary"
                icon={Play}
                loading={starting}
                disabled={!canStart}
                onClick={start}
              >
                {mode === 'single'
                  ? 'Start test submission'
                  : `Start ${countValid ? runCount : ''} test ${runCount === 1 ? 'submission' : 'submissions'}`}
              </Button>
              {summary && <p className="text-xs text-[#888888]">{summary}</p>}
            </div>
          </div>
        </div>
      </Panel>

      <Panel
        title="Test jobs"
        subtitle="Each job's submissions, by outcome. Open one for every submission's result and reports."
        bodyClassName="p-0"
      >
        {!jobs && !jobsError ? (
          <ListSkeleton rows={4} label="Loading test jobs…" />
        ) : jobsError && !jobs ? (
          <ErrorState message={jobsError} onRetry={loadJobs} />
        ) : jobs.data.length === 0 ? (
          <EmptyState
            icon={FlaskConical}
            title="No test jobs yet"
            message="Start a single submission or a bulk run above. Its results will appear here."
          />
        ) : (
          <>
            <ResultLegend className="px-5 py-3 border-b border-[#F0EEEB]" />
            <ul className="divide-y divide-[#F0EEEB]">
              {jobs.data.map((job) => (
                <JobRow key={job._id} job={job} />
              ))}
            </ul>
            <Pagination
              page={jobs.page}
              totalPages={jobs.totalPages}
              total={jobs.total}
              limit={jobs.limit}
              onPageChange={setPage}
              label="test jobs"
            />
          </>
        )}
      </Panel>

      <Toast toast={toast} onDismiss={() => setToast(null)} />
    </>
  );
}

function Check({ checked, onChange, label, hint }) {
  return (
    <label className="flex items-start gap-2.5 cursor-pointer">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 h-4 w-4 shrink-0 accent-[#E1261C]"
      />
      <span className="min-w-0">
        <span className="block text-sm font-medium text-[#0A0A0A]">{label}</span>
        {hint && <span className="block text-[11px] text-[#888888] mt-0.5">{hint}</span>}
      </span>
    </label>
  );
}

function ClaimPicker({
  claims,
  error,
  onRetry,
  mode,
  singleId,
  onPickSingle,
  selected,
  onToggle,
  onSelectAll,
  onSelectNone,
  claimantName,
}) {
  const readyCount = (claims || []).filter((claim) => claim.ready).length;

  return (
    <fieldset className="min-w-0">
      <legend className="sr-only">{claimantName} claims to submit</legend>
      <div className="flex flex-wrap items-end justify-between gap-2 mb-2">
        <p className="text-xs font-semibold text-[#4A4A4A]">
          {claimantName} claims
          {claims && (
            <span className="font-normal text-[#888888]">
              {' '}· {readyCount} of {claims.length} ready
            </span>
          )}
        </p>
        {mode === 'bulk' && readyCount > 0 && (
          <div className="flex gap-3 text-xs">
            <button type="button" onClick={onSelectAll} className="font-semibold text-[#E1261C] hover:text-[#B11912]">
              Select all ready
            </button>
            <button type="button" onClick={onSelectNone} className="font-semibold text-[#888888] hover:text-[#0A0A0A]">
              Clear
            </button>
          </div>
        )}
      </div>

      <div className="rounded-lg border border-[#E8E6E3] max-h-[420px] overflow-y-auto">
        {!claims && !error ? (
          <ListSkeleton rows={3} label="Finding claims…" />
        ) : error ? (
          <ErrorState message={error} onRetry={onRetry} />
        ) : claims.length === 0 ? (
          <EmptyState
            title={`No claims filed under ${claimantName}`}
            message={`File a claim through the normal claim form with the name ${claimantName}, then refresh. Only claims filed under that name can be used for tests.`}
          />
        ) : (
          <ul className="divide-y divide-[#F0EEEB]">
            {claims.map((claim) => {
              const checked = mode === 'single' ? singleId === claim._id : selected.includes(claim._id);
              const inputId = `claim-${claim._id}`;
              const last = claim.tests?.last_status ? RUN_STATUS[claim.tests.last_status] : null;
              return (
                <li key={claim._id}>
                  <label
                    htmlFor={inputId}
                    className={`flex gap-3 px-3.5 py-3 ${
                      claim.ready ? 'cursor-pointer hover:bg-[#FDF8F7]' : 'cursor-not-allowed opacity-75'
                    } ${checked ? 'bg-[#FDF8F7]' : ''}`}
                  >
                    <input
                      id={inputId}
                      type={mode === 'single' ? 'radio' : 'checkbox'}
                      name={mode === 'single' ? 'test-claim' : undefined}
                      checked={checked}
                      disabled={!claim.ready}
                      onChange={() => (mode === 'single' ? onPickSingle(claim._id) : onToggle(claim._id))}
                      className="mt-1 h-4 w-4 shrink-0 accent-[#E1261C]"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-2">
                        <Mono className="font-semibold text-[#0A0A0A]">{claim.case_number}</Mono>
                        {claim.ready ? (
                          <Badge tone="success">Ready</Badge>
                        ) : (
                          <Badge tone="danger">Not ready</Badge>
                        )}
                      </span>
                      <span className="block text-xs text-[#4A4A4A] mt-1">
                        {claim.claimant_name}
                        {claim.city ? ` · ${claim.city}` : ''} · filed {formatDate(claim.created_at)}
                      </span>
                      <span className="block text-xs text-[#888888] mt-0.5">
                        {claim.property_count} {claim.property_count === 1 ? 'property' : 'properties'}
                        {claim.total_value ? ` · ${money(claim.total_value)}` : ''} · {claim.document_count}{' '}
                        {claim.document_count === 1 ? 'document' : 'documents'}
                      </span>
                      {claim.tests?.runs > 0 && (
                        <span className="block text-[11px] text-[#888888] mt-0.5">
                          Tested {claim.tests.runs}× · {claim.tests.passed} passed
                          {last ? ` · last ${last.label.toLowerCase()} ${relativeTime(claim.tests.last_at)}` : ''}
                        </span>
                      )}
                      {!claim.ready && (
                        <span className="block text-[11px] font-medium text-[#B11912] mt-1">
                          {claim.problems.join(' ')}
                        </span>
                      )}
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </fieldset>
  );
}

function JobRow({ job }) {
  const c = job.counts;
  return (
    <li>
      <Link
        href={`/admin/test-submissions/${job._id}`}
        className="grid grid-cols-1 md:grid-cols-[minmax(0,18.5rem)_minmax(0,1fr)_7rem] gap-x-6 gap-y-3 px-5 py-4 hover:bg-[#FDF8F7] transition-colors"
      >
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Mono className="font-semibold text-[#E1261C]">{job.job_number}</Mono>
            <JobStatusBadge status={job.status} />
          </div>
          <p className="text-xs text-[#4A4A4A] mt-1">
            {job.mode === 'single' ? 'Single submission' : `Bulk · ${job.requested_count} submissions`}
            {job.source_count > 1 ? ` · ${job.source_count} claims` : ''}
          </p>
          <p className="text-[11px] text-[#888888] mt-0.5 truncate">
            {relativeTime(job.created_at)}
            {job.started_by ? ` · ${job.started_by}` : ''}
            {job.notes ? ` · ${job.notes}` : ''}
          </p>
        </div>

        <div className="min-w-0 self-center">
          <ResultBar counts={c} />
          <p className="text-xs text-[#4A4A4A] mt-2">{countsInWords(c)}</p>
        </div>

        <div className="md:text-right self-center">
          <p className="text-xl font-semibold text-[#0A0A0A] leading-tight">{percent(job.pass_rate)}</p>
          <p className="text-[11px] text-[#888888]">
            passed{job.finished_count ? ` of ${job.finished_count} finished` : ''}
          </p>
        </div>
      </Link>
    </li>
  );
}
