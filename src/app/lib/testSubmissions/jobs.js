import TestSubmissionJob from '../../models/testSubmissionJob';
import TestSubmissionRun, { FINAL_RUN_STATUSES } from '../../models/testSubmissionRun';

/**
 * Bookkeeping shared by the runner, the report endpoints and the admin API:
 * totals, timeouts, pausing and cancelling, and the shapes the page reads.
 */

const COUNT_KEYS = [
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

const OPEN_JOB_STATUSES = ['queued', 'running', 'paused', 'waiting'];

/**
 * Serialise work on one run within this process: its answer and its reports
 * can arrive together, and each is a read-then-write.
 */
export function withRunLock(runId, fn) {
  const locks = (globalThis.__cmcTestRunLocks ??= new Map());
  const key = String(runId);
  const previous = locks.get(key) || Promise.resolve();
  const next = previous.then(fn);
  const tail = next.catch(() => {});
  locks.set(key, tail);
  tail.then(() => {
    if (locks.get(key) === tail) locks.delete(key);
  });
  return next;
}

/**
 * Bring a job's totals and status up to date: time out runs whose result
 * never came, recount, and close the job once nothing is left outstanding.
 *
 * @returns {Promise<object|null>} the job as it now stands
 */
export async function refreshJob(jobId) {
  const job = await TestSubmissionJob.findById(jobId).lean();
  if (!job) return null;
  const now = new Date();

  const minutes = job.options?.result_timeout_minutes || 30;
  const message = `No final report from the automation within ${minutes} minutes.`;
  await TestSubmissionRun.updateMany(
    {
      job_id: job._id,
      status: { $in: ['awaiting', 'processing'] },
      last_activity_at: { $lt: new Date(now.getTime() - minutes * 60_000) },
    },
    {
      $set: { status: 'timed_out', completed_at: now, message },
      $push: { events: { at: now, source: 'system', kind: 'timed_out', message } },
    },
  );

  const grouped = await TestSubmissionRun.aggregate([
    { $match: { job_id: job._id } },
    { $group: { _id: '$status', n: { $sum: 1 } } },
  ]);
  const counts = { total: 0 };
  for (const key of COUNT_KEYS) counts[key] = 0;
  for (const { _id, n } of grouped) {
    if (_id in counts) counts[_id] = n;
    counts.total += n;
  }

  const unsent = counts.queued + counts.sending;
  const outstanding = counts.awaiting + counts.processing;
  let status = job.status;
  if (OPEN_JOB_STATUSES.includes(status) && unsent === 0) {
    status = outstanding > 0 ? 'waiting' : 'completed';
  }

  const set = { counts };
  if (status !== job.status) set.status = status;
  if (status === 'completed' && !job.finished_at) set.finished_at = now;

  // Only if nothing else moved the job meanwhile (a cancel, a pause).
  const updated = await TestSubmissionJob.findOneAndUpdate(
    { _id: job._id, status: job.status },
    { $set: set },
    { new: true },
  ).lean();
  return updated || TestSubmissionJob.findById(job._id).lean();
}

/** Stop sending: used for the safety checks. Returns true if it paused. */
export async function pauseJob(jobId, reason) {
  const result = await TestSubmissionJob.updateOne(
    { _id: jobId, status: 'running' },
    { $set: { status: 'paused', pause_reason: reason } },
  );
  if (result.modifiedCount > 0) {
    console.warn('[test-submissions] job paused', String(jobId), reason);
    return true;
  }
  return false;
}

/**
 * Cancel what has not been sent. Runs already with the automation carry on
 * recording whatever it reports.
 */
export async function cancelJob(jobId, adminEmail) {
  const now = new Date();
  const job = await TestSubmissionJob.findOneAndUpdate(
    { _id: jobId, status: { $in: OPEN_JOB_STATUSES } },
    {
      $set: {
        status: 'cancelled',
        cancelled_at: now,
        cancelled_by: adminEmail || '',
        finished_at: now,
      },
    },
    { new: true },
  ).lean();
  if (!job) return null;

  const message = 'Cancelled before it was sent.';
  await TestSubmissionRun.updateMany(
    { job_id: job._id, status: 'queued' },
    {
      $set: { status: 'cancelled', completed_at: now, message },
      $push: { events: { at: now, source: 'system', kind: 'cancelled', message } },
    },
  );
  return refreshJob(job._id);
}

/** Carry on after a safety pause. The caller starts the runner. */
export async function resumeJob(jobId, adminEmail) {
  const job = await TestSubmissionJob.findOne({ _id: jobId, status: 'paused' }).lean();
  if (!job) return null;
  const set = {
    status: 'running',
    resumed_at: new Date(),
    resumed_by: adminEmail || '',
  };
  // The admin has seen the first answer and vouches for the mode, so the
  // rest of the job is not held to the check again.
  if (job.simulation_ack === 'missing' || job.simulation_ack === 'pending') {
    set.simulation_ack = 'overridden';
  }
  return TestSubmissionJob.findOneAndUpdate(
    { _id: job._id, status: 'paused' },
    { $set: set },
    { new: true },
  ).lean();
}

const iso = (value) => (value ? new Date(value).toISOString() : null);

export function serializeJob(job) {
  const counts = { total: 0, ...Object.fromEntries(COUNT_KEYS.map((k) => [k, 0])), ...(job.counts || {}) };
  const finished =
    counts.passed + counts.partial + counts.failed + counts.error + counts.timed_out;
  return {
    _id: String(job._id),
    job_number: job.job_number,
    mode: job.mode,
    status: job.status,
    requested_count: job.requested_count,
    source_count: (job.source_case_ids || []).length,
    source_case_ids: (job.source_case_ids || []).map(String),
    options: {
      concurrency: job.options?.concurrency ?? 1,
      delay_seconds: job.options?.delay_seconds ?? 0,
      include_documents: job.options?.include_documents !== false,
      require_simulation_ack: job.options?.require_simulation_ack !== false,
      result_timeout_minutes: job.options?.result_timeout_minutes ?? 30,
    },
    simulation_ack: job.simulation_ack,
    pause_reason: job.pause_reason || '',
    automation_host: job.automation_host || '',
    notify_url: job.notify_url || '',
    notes: job.notes || '',
    started_by: job.started_by?.admin_email || '',
    counts,
    finished_count: finished,
    sent_count: counts.total - counts.queued - counts.cancelled,
    // Of the runs that finished, the share that fully went through.
    pass_rate: finished > 0 ? counts.passed / finished : null,
    created_at: iso(job.createdAt),
    started_at: iso(job.started_at),
    finished_at: iso(job.finished_at),
    cancelled_at: iso(job.cancelled_at),
    cancelled_by: job.cancelled_by || '',
    resumed_at: iso(job.resumed_at),
    resumed_by: job.resumed_by || '',
  };
}

function durationMs(run) {
  if (!run.sent_at || !run.completed_at) return null;
  return new Date(run.completed_at).getTime() - new Date(run.sent_at).getTime();
}

function resultTally(results = []) {
  return {
    passed: results.filter((r) => r.outcome === 'passed').length,
    failed: results.filter((r) => r.outcome === 'failed').length,
    pending: results.filter((r) => r.outcome === 'pending').length,
  };
}

/** A run as the job's table lists it. */
export function serializeRunSummary(run) {
  return {
    _id: String(run._id),
    run_id: run.run_id,
    sequence: run.sequence,
    status: run.status,
    final: FINAL_RUN_STATUSES.includes(run.status),
    source: {
      case_id: run.source?.case_id ? String(run.source.case_id) : null,
      case_number: run.source?.case_number || '',
      claimant_name: run.source?.claimant_name || '',
    },
    property_count: (run.property_ids || []).length,
    document_count: (run.documents || []).length,
    missing_document_count: (run.missing_documents || []).length,
    results: resultTally(run.results),
    automation_task_id: run.automation_task_id || '',
    last_stage: run.last_stage || '',
    message: run.message || '',
    simulation_confirmed: run.simulation_confirmed,
    filing_suspected: !!run.filing_suspected,
    report_count: (run.events || []).filter((e) => e.source === 'notify' || e.source === 'webhook').length,
    sent_at: iso(run.sent_at),
    answered_at: iso(run.answered_at),
    completed_at: iso(run.completed_at),
    last_activity_at: iso(run.last_activity_at),
    duration_ms: durationMs(run),
  };
}

/** A run in full, for its own panel. The request was redacted when stored. */
export function serializeRun(run) {
  return {
    ...serializeRunSummary(run),
    job_id: String(run.job_id),
    job_number: run.job_number || '',
    property_ids: run.property_ids || [],
    documents: run.documents || [],
    missing_documents: run.missing_documents || [],
    request: run.request || null,
    response: {
      http_status: run.response?.http_status ?? null,
      body: run.response?.body || '',
      received_at: iso(run.response?.received_at),
      duration_ms: run.response?.duration_ms ?? null,
    },
    poll_url: run.poll_url || '',
    results: (run.results || []).map((r) => ({
      property_id: r.property_id || '',
      outcome: r.outcome,
      status: r.status || '',
      claim_id: r.claim_id || '',
      message: r.message || '',
      updated_at: iso(r.updated_at),
    })),
    events: (run.events || []).map((e) => ({
      at: iso(e.at),
      source: e.source,
      kind: e.kind,
      status: e.status || '',
      outcome: e.outcome || '',
      stage: e.stage || '',
      message: e.message || '',
      property_id: e.property_id || '',
      claim_id: e.claim_id || '',
      error_type: e.error_type || '',
      error_code: e.error_code || '',
      data: e.data || '',
    })),
  };
}
