import connectToDatabase from '../mongodb';
import TestSubmissionJob from '../../models/testSubmissionJob';
import TestSubmissionRun, { FINAL_RUN_STATUSES } from '../../models/testSubmissionRun';
import { buildTestSubmission } from './sources';
import {
  MAX_CONCURRENCY,
  MAX_EVENTS_PER_RUN,
  automationBaseUrl,
  automationHost,
  capForStorage,
  requestTimeoutMs,
} from './config';
import { pauseJob, refreshJob, withRunLock } from './jobs';
import { aggregateResults, classifyResponse, clip, mergeResults } from './outcome';

/**
 * Sends a job's runs to the claim automation, in the background of this
 * server process.
 *
 * A job is worked by one runner per process (the registry below), and each run
 * is claimed with an atomic update before it is sent, so no run goes out twice
 * even if another process picks the job up. A job whose runner disappears —
 * the server restarted — is picked up again the next time the admin page asks
 * about it (resumeStalledJobs).
 *
 * Two safety stops, both pausing the job until an admin looks:
 *  - until the automation confirms it is in simulation mode, only one
 *    submission is in flight, and an answer without that confirmation pauses
 *    the job. A machine that ignores the flag therefore files at most one
 *    claim rather than the whole batch.
 *  - any answer or report that reads like a filed claim pauses the job.
 */

const STALE_AFTER_MS = 90_000;
const HEARTBEAT_MS = 15_000;

const runners = () => (globalThis.__cmcTestSubmissionRunners ??= new Map());

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function isRunnerActive(jobId) {
  return runners().has(String(jobId));
}

/** Start sending a job's runs, unless this process already is. */
export function ensureJobRunner(jobId) {
  const key = String(jobId);
  const registry = runners();
  if (registry.has(key)) return registry.get(key);
  const task = runJob(key)
    .catch((error) => console.error('[test-submissions] runner failed', key, error))
    .finally(() => registry.delete(key));
  registry.set(key, task);
  return task;
}

async function runJob(jobId) {
  await connectToDatabase();
  const now = new Date();
  const job = await TestSubmissionJob.findOneAndUpdate(
    { _id: jobId, status: { $in: ['queued', 'running'] } },
    { $set: { status: 'running', heartbeat_at: now } },
    { new: true },
  ).lean();
  if (!job) return;
  if (!job.started_at) {
    await TestSubmissionJob.updateOne({ _id: jobId, started_at: null }, { $set: { started_at: now } });
  }

  const heartbeat = setInterval(() => {
    TestSubmissionJob.updateOne({ _id: jobId }, { $set: { heartbeat_at: new Date() } }).catch(() => {});
  }, HEARTBEAT_MS);

  try {
    const workers = Math.min(Math.max(Number(job.options?.concurrency) || 1, 1), MAX_CONCURRENCY);
    await Promise.all(Array.from({ length: workers }, (_, index) => worker(jobId, index)));
  } finally {
    clearInterval(heartbeat);
    await refreshJob(jobId).catch((error) =>
      console.error('[test-submissions] could not refresh job', jobId, error),
    );
  }
}

async function worker(jobId, index) {
  for (;;) {
    const job = await TestSubmissionJob.findById(jobId).lean();
    if (!job || job.status !== 'running') return;

    // One at a time until the automation has confirmed simulation mode.
    if (index > 0 && job.simulation_ack === 'pending') {
      await sleep(1500);
      continue;
    }

    const now = new Date();
    const run = await TestSubmissionRun.findOneAndUpdate(
      { job_id: job._id, status: 'queued' },
      { $set: { status: 'sending', sent_at: now, last_activity_at: now } },
      { sort: { sequence: 1 }, new: true },
    ).lean();
    if (!run) return;

    await sendRun(job, run);
    await refreshJob(jobId);

    const pause = Math.max(Number(job.options?.delay_seconds) || 0, 0) * 1000;
    if (pause > 0) await waitWhileRunning(jobId, pause);
  }
}

/** Sleep between submissions, waking early if the job stops. */
async function waitWhileRunning(jobId, ms) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    await sleep(Math.min(2000, until - Date.now()));
    const job = await TestSubmissionJob.findById(jobId).select('status').lean();
    if (!job || job.status !== 'running') return;
  }
}

function describeTransportError(error) {
  const code = error?.cause?.code || error?.code || '';
  if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
    return `No answer from the automation within ${Math.round(requestTimeoutMs() / 1000)} seconds.`;
  }
  if (code === 'UND_ERR_HEADERS_TIMEOUT') {
    return 'No answer from the automation within 5 minutes (the longest a response may take to start).';
  }
  if (code === 'ECONNREFUSED') return 'The automation refused the connection. Is it running?';
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') {
    return "The automation's address could not be resolved.";
  }
  if (code === 'ECONNRESET' || code === 'UND_ERR_SOCKET') {
    return 'The connection to the automation dropped before it answered.';
  }
  return clip(error?.cause?.message || error?.message || 'The request to the automation failed.');
}

/** The run could not be sent, or got no usable answer. */
async function recordError(run, message, { kind, durationMs = null, sent }) {
  return withRunLock(run._id, async () => {
    const current = await TestSubmissionRun.findById(run._id).lean();
    if (!current) return;
    const now = new Date();
    // A report may already have shown the automation working on it; that
    // stands, and the missing answer is only noted.
    const keep = current.status !== 'sending';
    await TestSubmissionRun.updateOne(
      { _id: run._id },
      {
        $set: {
          ...(keep ? {} : { status: 'error', completed_at: now, message }),
          last_activity_at: now,
          ...(sent ? { 'response.duration_ms': durationMs } : {}),
        },
        $push: {
          events: {
            $each: [{ at: now, source: 'system', kind, outcome: 'failed', message }],
            $slice: -MAX_EVENTS_PER_RUN,
          },
        },
      },
    );
  });
}

/** Record the automation's answer to the request. */
async function recordAnswer(run, verdict, { httpStatus, body, durationMs }) {
  return withRunLock(run._id, async () => {
    const current = await TestSubmissionRun.findById(run._id).lean();
    if (!current) return null;
    const now = new Date();

    let results = mergeResults(current.results || [], verdict.results);
    let status;
    if (verdict.results.length > 0 && verdict.status !== 'failed' && verdict.status !== 'error') {
      status = aggregateResults(results);
    } else {
      status = verdict.status;
      if (status === 'passed' || status === 'failed') {
        results = results.map((r) =>
          r.outcome === 'pending' ? { ...r, outcome: status, updated_at: now } : r,
        );
      }
    }

    // A report that already settled the run, or showed it under way, is newer
    // news than an answer that only says "accepted".
    const settledByReport = FINAL_RUN_STATUSES.includes(current.status);
    if (status === 'awaiting' || status === 'processing') {
      if (settledByReport) status = current.status;
      else if (current.status === 'processing') status = 'processing';
    }

    const final = FINAL_RUN_STATUSES.includes(status);
    await TestSubmissionRun.updateOne(
      { _id: run._id },
      {
        $set: {
          status,
          results,
          response: {
            http_status: httpStatus,
            body: capForStorage(body, 20_000),
            received_at: now,
            duration_ms: durationMs,
          },
          answered_at: now,
          last_activity_at: now,
          ...(verdict.message ? { message: verdict.message } : {}),
          ...(verdict.taskId ? { automation_task_id: verdict.taskId } : {}),
          ...(verdict.pollUrl ? { poll_url: verdict.pollUrl } : {}),
          simulation_confirmed: verdict.simulation || current.simulation_confirmed === true,
          ...(verdict.filing ? { filing_suspected: true } : {}),
          ...(final && !current.completed_at ? { completed_at: now } : {}),
        },
        $push: {
          events: {
            $each: [
              {
                at: now,
                source: 'response',
                kind: 'answer',
                status: `HTTP ${httpStatus}`,
                outcome: final ? status : 'progress',
                message: verdict.message,
                data: capForStorage(body),
              },
            ],
            $slice: -MAX_EVENTS_PER_RUN,
          },
        },
      },
    );
    return status;
  });
}

/** Build one run's submission from its claim, send it, and record the answer. */
async function sendRun(job, run) {
  const base = automationBaseUrl();
  let built;
  try {
    if (!base) {
      throw new Error(
        'No automation address is configured. Set EXTENSION_URL or TEST_SUBMISSION_AUTOMATION_URL.',
      );
    }
    built = await buildTestSubmission(run.source?.case_id, {
      includeDocuments: job.options?.include_documents !== false,
      testRun: {
        run_id: run.run_id,
        job_id: String(job._id),
        job_number: job.job_number,
        sequence: run.sequence,
        total: job.requested_count,
        source_case_id: run.source?.case_number || '',
        notify_url: job.notify_url || '',
      },
    });
  } catch (error) {
    // Nothing was sent, so the simulation check is still to come.
    await recordError(run, clip(error.message), { kind: 'not_sent', sent: false });
    return;
  }

  const sentAt = new Date();
  await TestSubmissionRun.updateOne(
    { _id: run._id },
    {
      $set: {
        request: built.stored,
        property_ids: built.propertyIds,
        documents: built.documents,
        missing_documents: built.missing,
        'source.claimant_name': built.claimantName,
        results: built.propertyIds.map((id) => ({ property_id: id, outcome: 'pending', updated_at: sentAt })),
        sent_at: sentAt,
      },
      $push: {
        events: {
          at: sentAt,
          source: 'system',
          kind: 'sent',
          outcome: 'progress',
          message: `Sent to ${automationHost()}: ${built.propertyIds.length} ${
            built.propertyIds.length === 1 ? 'property' : 'properties'
          }, ${built.documents.length} ${built.documents.length === 1 ? 'document' : 'documents'}${
            built.missing.length ? ` (${built.missing.length} could not be linked)` : ''
          }.`,
        },
      },
    },
  );

  let response;
  let raw = '';
  try {
    response = await fetch(`${base}/api/claim-submission`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(built.payload),
      signal: AbortSignal.timeout(requestTimeoutMs()),
    });
    raw = await response.text().catch(() => '');
  } catch (error) {
    const message = describeTransportError(error);
    console.error('[test-submissions] no answer', run.run_id, error?.cause?.code || error?.name, message);
    await recordError(run, message, {
      kind: 'no_answer',
      durationMs: Date.now() - sentAt.getTime(),
      sent: true,
    });
    await settleSimulationCheck(job, run, null);
    return;
  }

  // Anything that is not JSON is kept as text: an error page says what broke.
  let body = null;
  try {
    body = raw ? JSON.parse(raw) : null;
  } catch {
    body = raw;
  }

  const verdict = classifyResponse({ ok: response.ok, httpStatus: response.status, body });
  await recordAnswer(run, verdict, {
    httpStatus: response.status,
    body,
    durationMs: Date.now() - sentAt.getTime(),
  });

  if (verdict.filing) {
    await pauseJob(
      job._id,
      `Submission #${run.sequence} reported a filed claim. A simulated run must stop before the final Submit — check the automation before continuing.`,
    );
  }
  await settleSimulationCheck(job, run, verdict);
}

/**
 * The first answer decides whether the job may go on sending: it has to say
 * the automation ran in simulation mode.
 */
async function settleSimulationCheck(job, run, verdict) {
  const latest = await TestSubmissionJob.findById(job._id).select('simulation_ack').lean();
  if (latest?.simulation_ack !== 'pending') return;

  // A progress report for this run may already have said so.
  const confirmedByReport =
    !verdict?.simulation &&
    (await TestSubmissionRun.exists({ _id: run._id, simulation_confirmed: true }));

  if (verdict?.simulation || confirmedByReport) {
    await TestSubmissionJob.updateOne(
      { _id: job._id, simulation_ack: 'pending' },
      { $set: { simulation_ack: 'confirmed' } },
    );
    return;
  }

  await TestSubmissionJob.updateOne(
    { _id: job._id, simulation_ack: 'pending' },
    { $set: { simulation_ack: 'missing' } },
  );
  await pauseJob(
    job._id,
    verdict
      ? `The automation's answer to submission #${run.sequence} did not confirm simulation mode (it should include "simulation": true). Check that submission was not filed before continuing.`
      : `Submission #${run.sequence} got no answer, so simulation mode could not be confirmed. Check that it was not filed before continuing.`,
  );
}

/**
 * Pick up jobs whose runner is gone — the server restarted mid-job — and carry
 * on with them. A run that was waiting on the automation when that happened
 * lost its answer; it is closed as an error, and any later report still lands.
 */
export async function resumeStalledJobs() {
  const staleBefore = new Date(Date.now() - STALE_AFTER_MS);
  const jobs = await TestSubmissionJob.find({
    status: { $in: ['queued', 'running'] },
    $or: [
      { heartbeat_at: { $lt: staleBefore } },
      { heartbeat_at: null, createdAt: { $lt: staleBefore } },
    ],
  }).lean();

  for (const job of jobs) {
    if (isRunnerActive(job._id)) continue;

    const now = new Date();
    const message =
      "This app restarted while waiting for the automation's answer, so the answer was lost. A later report from the automation will still be recorded.";
    const orphaned = await TestSubmissionRun.find({ job_id: job._id, status: 'sending' })
      .select('_id sequence')
      .lean();
    if (orphaned.length) {
      await TestSubmissionRun.updateMany(
        { _id: { $in: orphaned.map((r) => r._id) }, status: 'sending' },
        {
          $set: { status: 'error', completed_at: now, message },
          $push: { events: { at: now, source: 'system', kind: 'interrupted', outcome: 'failed', message } },
        },
      );
      if (job.simulation_ack === 'pending') {
        await TestSubmissionJob.updateOne(
          { _id: job._id, simulation_ack: 'pending' },
          { $set: { simulation_ack: 'missing' } },
        );
        await pauseJob(
          job._id,
          `Submission #${orphaned[0].sequence} was in flight when the app restarted, so simulation mode was never confirmed. Check that it was not filed before continuing.`,
        );
        await refreshJob(job._id);
        continue;
      }
    }
    ensureJobRunner(job._id);
  }
}
