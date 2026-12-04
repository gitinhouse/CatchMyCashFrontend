import { NextResponse } from 'next/server';
import { Types } from 'mongoose';
import connectToDatabase from '../../../lib/mongodb';
import { withAdmin } from '../../../lib/adminAuth';
import AdminActivity from '../../../models/adminActivity';
import TestSubmissionJob from '../../../models/testSubmissionJob';
import TestSubmissionRun from '../../../models/testSubmissionRun';
import {
  MAX_CONCURRENCY,
  MAX_RUNS_PER_JOB,
  automationBaseUrl,
  automationHost,
  newJobNumber,
  newRunId,
  notifyUrlFor,
} from '../../../lib/testSubmissions/config';
import { refreshJob, serializeJob } from '../../../lib/testSubmissions/jobs';
import { ensureJobRunner, resumeStalledJobs } from '../../../lib/testSubmissions/runner';
import { findTestClaims, TEST_CLAIMANT_NAME } from '../../../lib/testSubmissions/sources';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const OPEN_STATUSES = ['queued', 'running', 'paused', 'waiting'];
// A job holding unsent runs. Only one at a time: they would share the same
// automation machine and muddle each other's timings.
const SENDING_STATUSES = ['queued', 'running', 'paused'];

const badRequest = (error, status = 400) => NextResponse.json({ error }, { status });

function boundedInt(value, { min, max, fallback }) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(Math.max(Math.round(number), min), max);
}

/** Test jobs, newest first. */
export const GET = withAdmin(async (req) => {
  const { searchParams } = new URL(req.url);
  const page = Math.max(parseInt(searchParams.get('page'), 10) || 1, 1);
  const limit = Math.min(Math.max(parseInt(searchParams.get('limit'), 10) || 20, 1), 50);

  await connectToDatabase();
  await resumeStalledJobs();

  // Bring open jobs up to date, so their totals and timeouts are current.
  const open = await TestSubmissionJob.find({ status: { $in: OPEN_STATUSES } })
    .select('_id')
    .lean();
  for (const job of open) await refreshJob(job._id);

  const [total, jobs] = await Promise.all([
    TestSubmissionJob.countDocuments({}),
    TestSubmissionJob.find({})
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
  ]);

  return NextResponse.json({
    data: jobs.map(serializeJob),
    page,
    limit,
    total,
    totalPages: Math.max(Math.ceil(total / limit), 1),
    automation: { configured: !!automationBaseUrl(), host: automationHost() },
    limits: { max_runs: MAX_RUNS_PER_JOB, max_concurrency: MAX_CONCURRENCY },
    claimant_name: TEST_CLAIMANT_NAME,
  });
});

/**
 * Start a test job: one submission of one claim, or a batch that cycles
 * through the chosen claims.
 */
export const POST = withAdmin(async (req, _ctx, admin) => {
  const body = await req.json();

  if (body?.confirm_simulation !== true) {
    return badRequest(
      'Confirm that simulation mode is switched on in the automation before starting.',
    );
  }
  if (!automationBaseUrl()) {
    return badRequest(
      'No automation address is configured. Set EXTENSION_URL or TEST_SUBMISSION_AUTOMATION_URL.',
      503,
    );
  }

  const mode = body.mode === 'bulk' ? 'bulk' : 'single';
  const caseIds = [
    ...new Set((Array.isArray(body.case_ids) ? body.case_ids : []).map(String)),
  ].filter((id) => Types.ObjectId.isValid(id));
  if (caseIds.length === 0) {
    return badRequest(`Choose at least one ${TEST_CLAIMANT_NAME} claim.`);
  }
  if (mode === 'single' && caseIds.length !== 1) {
    return badRequest('A single test submits exactly one claim.');
  }

  const count = mode === 'single' ? 1 : Number(body.count);
  if (!Number.isInteger(count) || count < 1 || count > MAX_RUNS_PER_JOB) {
    return badRequest(`Choose between 1 and ${MAX_RUNS_PER_JOB} submissions.`);
  }

  const options = {
    concurrency: mode === 'single' ? 1 : boundedInt(body.concurrency, { min: 1, max: MAX_CONCURRENCY, fallback: 1 }),
    delay_seconds: mode === 'single' ? 0 : boundedInt(body.delay_seconds, { min: 0, max: 600, fallback: 0 }),
    include_documents: body.include_documents !== false,
    require_simulation_ack: body.require_simulation_ack !== false,
    result_timeout_minutes: boundedInt(body.result_timeout_minutes, { min: 5, max: 240, fallback: 30 }),
  };
  const notes = String(body.notes ?? '').trim().slice(0, 200);

  await connectToDatabase();
  await resumeStalledJobs();

  const busy = await TestSubmissionJob.findOne({ status: { $in: SENDING_STATUSES } })
    .select('job_number status')
    .lean();
  if (busy) {
    return NextResponse.json(
      {
        error: `Test job ${busy.job_number} is still ${busy.status}. Let it finish sending or cancel it first.`,
        job_id: String(busy._id),
      },
      { status: 409 },
    );
  }

  // The claims are checked here, and again as each submission is built.
  const claims = await findTestClaims();
  const byId = new Map(claims.map((claim) => [claim._id, claim]));
  const unknown = caseIds.filter((id) => !byId.has(id));
  if (unknown.length) {
    return badRequest(
      `Only claims filed under the name ${TEST_CLAIMANT_NAME} can be used for tests.`,
    );
  }
  const chosen = caseIds.map((id) => byId.get(id));
  const blocked = chosen.find((claim) => !claim.ready);
  if (blocked) {
    return badRequest(
      `Claim ${blocked.case_number} cannot be submitted: ${blocked.problems.join(' ')}`,
    );
  }

  const now = new Date();
  let job = null;
  for (let attempt = 0; attempt < 3 && !job; attempt += 1) {
    try {
      job = await TestSubmissionJob.create({
        job_number: newJobNumber(now),
        mode,
        status: 'queued',
        requested_count: count,
        source_case_ids: chosen.map((claim) => claim._id),
        options,
        simulation_ack: options.require_simulation_ack ? 'pending' : 'not_required',
        automation_host: automationHost(),
        notify_url: notifyUrlFor(req),
        notes,
        started_by: { admin_id: admin.id ? String(admin.id) : null, admin_email: admin.email || '' },
      });
    } catch (error) {
      if (error?.code !== 11000) throw error;
    }
  }
  if (!job) throw new Error('Could not number the job. Please try again.');

  await TestSubmissionRun.insertMany(
    Array.from({ length: count }, (_, index) => {
      const claim = chosen[index % chosen.length];
      return {
        job_id: job._id,
        job_number: job.job_number,
        run_id: newRunId(),
        sequence: index + 1,
        status: 'queued',
        source: {
          case_id: claim._id,
          case_number: claim.case_number,
          user_id: claim.user_id,
          claimant_name: claim.claimant_name,
        },
        property_ids: claim.property_ids,
        queued_at: now,
        last_activity_at: now,
        events: [{ at: now, source: 'system', kind: 'queued', outcome: 'progress', message: 'Queued.' }],
      };
    }),
  );
  const fresh = await refreshJob(job._id);

  try {
    await AdminActivity.create({
      admin_id: admin.id,
      admin_email: admin.email,
      action: 'test_submission_started',
      summary: `Started test job ${job.job_number}: ${count} simulated ${
        count === 1 ? 'submission' : 'submissions'
      } from ${chosen.length} ${TEST_CLAIMANT_NAME} ${chosen.length === 1 ? 'claim' : 'claims'} (${chosen
        .map((claim) => claim.case_number)
        .join(', ')}).`,
      changes: { options: { from: null, to: options } },
    });
  } catch (error) {
    // The audit entry is not worth failing the test over.
    console.error('[test-submissions] could not log activity', error.message);
  }

  ensureJobRunner(job._id);

  return NextResponse.json({ data: serializeJob(fresh || job.toObject()) }, { status: 201 });
});
