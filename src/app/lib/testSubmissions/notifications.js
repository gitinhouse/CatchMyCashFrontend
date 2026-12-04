import TestSubmissionRun, { FINAL_RUN_STATUSES } from '../../models/testSubmissionRun';
import { MAX_EVENTS_PER_RUN, capForStorage, testRunIdFrom } from './config';
import { pauseJob, refreshJob, withRunLock } from './jobs';
import {
  aggregateResults,
  clip,
  confirmsSimulation,
  mergeResults,
  notificationMessage,
  notificationOutcome,
  notificationProperties,
  notificationStage,
  suggestsFiling,
} from './outcome';

/**
 * Reports the automation sends about a test run after answering it — through
 * /api/test-submissions/notify, or through the claims webhook when a build of
 * the automation only knows that one.
 *
 * A report lands on the test run and nowhere else: no claimant is emailed and
 * no case is changed, whatever the report says.
 */

/**
 * The run a report is about.
 *
 * @param {object} body
 * @param {object} [options]
 * @param {boolean} [options.matchTaskId]  Also match on the automation's task
 *   id. Only the test endpoint does: on the claims webhook a task id alone
 *   could belong to a real claim.
 */
export async function findRunForReport(body, { matchTaskId = false } = {}) {
  const runId = testRunIdFrom(body);
  if (runId) return TestSubmissionRun.findOne({ run_id: runId }).lean();
  if (!matchTaskId) return null;
  const taskId = String(body?.task_id ?? body?.taskId ?? '').trim();
  if (!taskId) return null;
  return TestSubmissionRun.findOne({ automation_task_id: taskId })
    .sort({ createdAt: -1 })
    .lean();
}

const text = (value, length = 120) => clip(value ?? '', length);

/**
 * Record one report against its run and update the run's status.
 *
 * @param {object} runDoc  The run, as findRunForReport returned it.
 * @param {object} body    The report as received.
 * @param {'notify'|'webhook'} source
 * @returns {Promise<{ status: string, sequence: number }|null>}
 */
export async function recordReport(runDoc, body, source) {
  const outcomeOfRun = await withRunLock(runDoc._id, async () => {
    const run = await TestSubmissionRun.findById(runDoc._id).lean();
    if (!run) return null;

    const now = new Date();
    const outcome = notificationOutcome(body);
    const properties = notificationProperties(body);
    const stage = notificationStage(body);
    const message = notificationMessage(body);
    const reportedStatus = text(body.status ?? body.state ?? body.event ?? '', 60);

    let results = (run.results || []).map((r) => ({ ...r }));
    if (properties.length) {
      results = mergeResults(
        results,
        properties.map((p) => ({
          property_id: p.property_id,
          outcome: outcome || 'pending',
          status: reportedStatus,
          claim_id: p.claim_id,
          message,
          updated_at: now,
        })),
      );
    } else if (outcome) {
      // A verdict on the whole submission settles whatever is still open.
      results = results.map((r) =>
        r.outcome === 'pending'
          ? { ...r, outcome, status: reportedStatus || r.status, message: message || r.message, updated_at: now }
          : r,
      );
    }

    let status = run.status;
    if (run.status !== 'cancelled') {
      if (outcome) {
        status = results.length ? aggregateResults(results) : outcome;
        if (status === 'awaiting') status = 'processing';
      } else if (
        !FINAL_RUN_STATUSES.includes(run.status) ||
        run.status === 'error' ||
        run.status === 'timed_out'
      ) {
        // Still working on it — including a run this app had given up on.
        status = 'processing';
      }
    }

    const filing = suggestsFiling(body, results);
    const taskId = text(body.task_id ?? body.taskId ?? '', 120);
    const becameFinal =
      FINAL_RUN_STATUSES.includes(status) &&
      (!FINAL_RUN_STATUSES.includes(run.status) || status !== run.status);

    const set = {
      status,
      results,
      last_activity_at: now,
      ...(stage ? { last_stage: stage } : {}),
      ...(message ? { message } : {}),
      ...(confirmsSimulation(body) ? { simulation_confirmed: true } : {}),
      ...(filing ? { filing_suspected: true } : {}),
      ...(taskId && !run.automation_task_id ? { automation_task_id: taskId } : {}),
      ...(becameFinal ? { completed_at: now } : {}),
    };

    await TestSubmissionRun.updateOne(
      { _id: run._id },
      {
        $set: set,
        $push: {
          events: {
            $each: [
              {
                at: now,
                source,
                kind: 'report',
                status: reportedStatus,
                outcome: outcome || 'progress',
                stage,
                message,
                property_id: properties.map((p) => p.property_id).join(', ').slice(0, 300),
                claim_id: properties.map((p) => p.claim_id).filter(Boolean).join(', ').slice(0, 300),
                error_type: text(body.error_type, 60),
                error_code: text(body.error_code, 60),
                data: capForStorage(body),
              },
            ],
            $slice: -MAX_EVENTS_PER_RUN,
          },
        },
      },
    );

    return { status, sequence: run.sequence, jobId: run.job_id, filing };
  });

  if (!outcomeOfRun) return null;

  if (outcomeOfRun.filing) {
    await pauseJob(
      outcomeOfRun.jobId,
      `Submission #${outcomeOfRun.sequence} reported a filed claim. A simulated run must stop before the final Submit — check the automation before continuing.`,
    );
  }
  await refreshJob(outcomeOfRun.jobId);

  return { status: outcomeOfRun.status, sequence: outcomeOfRun.sequence };
}

/**
 * For the claims webhook: take a report that belongs to a test run, so it
 * never reaches a claimant or a case. Returns null for every other report,
 * which the webhook then handles as it always has.
 *
 * Only an explicit test-run id diverts a report here. A report that names one
 * we do not know is still kept away from the claimant: it was never about a
 * real claim.
 *
 * @returns {Promise<{ status: number, body: object }|null>}
 */
export async function divertTestReport(body) {
  if (!testRunIdFrom(body)) return null;
  const run = await findRunForReport(body);
  if (!run) {
    console.warn('[webhook] report for an unknown test run; not sent to anyone', {
      test_run_id: testRunIdFrom(body),
    });
    return {
      status: 404,
      body: { message: 'Unknown test run. Nothing was sent to the claimant.' },
    };
  }
  const recorded = await recordReport(run, body, 'webhook');
  return {
    status: 200,
    body: {
      message: 'Test submission report recorded. Nothing was sent to the claimant.',
      test_run_id: run.run_id,
      run_status: recorded?.status || run.status,
    },
  };
}
