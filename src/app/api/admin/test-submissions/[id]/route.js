import { NextResponse } from 'next/server';
import { Types } from 'mongoose';
import connectToDatabase from '../../../../lib/mongodb';
import { withAdmin } from '../../../../lib/adminAuth';
import AdminActivity from '../../../../models/adminActivity';
import TestSubmissionJob from '../../../../models/testSubmissionJob';
import TestSubmissionRun, { FINAL_RUN_STATUSES } from '../../../../models/testSubmissionRun';
import {
  cancelJob,
  refreshJob,
  resumeJob,
  serializeJob,
  serializeRunSummary,
} from '../../../../lib/testSubmissions/jobs';
import { ensureJobRunner, resumeStalledJobs } from '../../../../lib/testSubmissions/runner';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function findJob(id) {
  if (Types.ObjectId.isValid(id)) {
    const byId = await TestSubmissionJob.findById(id).lean();
    if (byId) return byId;
  }
  return TestSubmissionJob.findOne({ job_number: String(id).toUpperCase() }).lean();
}

/** How long the finished runs took, from being sent to their final result. */
function timings(runs) {
  const durations = runs
    .filter((run) => FINAL_RUN_STATUSES.includes(run.status) && run.status !== 'cancelled')
    .map((run) => run.duration_ms)
    .filter((ms) => Number.isFinite(ms) && ms >= 0)
    .sort((a, b) => a - b);
  if (durations.length === 0) return { count: 0, average_ms: null, median_ms: null, fastest_ms: null, slowest_ms: null };
  const middle = Math.floor(durations.length / 2);
  return {
    count: durations.length,
    average_ms: Math.round(durations.reduce((sum, ms) => sum + ms, 0) / durations.length),
    median_ms:
      durations.length % 2
        ? durations[middle]
        : Math.round((durations[middle - 1] + durations[middle]) / 2),
    fastest_ms: durations[0],
    slowest_ms: durations[durations.length - 1],
  };
}

/** A job with every one of its runs. */
export const GET = withAdmin(async (req, ctx) => {
  const { id } = await ctx.params;
  await connectToDatabase();

  const found = await findJob(id);
  if (!found) return NextResponse.json({ error: 'Test job not found' }, { status: 404 });

  if (['queued', 'running'].includes(found.status)) await resumeStalledJobs();
  const job = (await refreshJob(found._id)) || found;

  const runs = await TestSubmissionRun.find({ job_id: job._id })
    .select('-request -response.body -events.data')
    .sort({ sequence: 1 })
    .lean();
  const rows = runs.map(serializeRunSummary);

  return NextResponse.json({
    data: {
      job: serializeJob(job),
      runs: rows,
      metrics: {
        timings: timings(rows),
        simulation_confirmed: rows.filter((r) => r.simulation_confirmed === true).length,
        filing_suspected: rows.filter((r) => r.filing_suspected).length,
        reports: rows.reduce((sum, r) => sum + r.report_count, 0),
      },
    },
  });
});

/** Cancel a job, or carry on after a safety pause. */
export const PATCH = withAdmin(async (req, ctx, admin) => {
  const { id } = await ctx.params;
  const body = await req.json();
  await connectToDatabase();

  const found = await findJob(id);
  if (!found) return NextResponse.json({ error: 'Test job not found' }, { status: 404 });

  if (body?.action === 'cancel') {
    const job = await cancelJob(found._id, admin.email);
    if (!job) {
      return NextResponse.json(
        { error: `Test job ${found.job_number} has already ${found.status === 'cancelled' ? 'been cancelled' : 'finished'}.` },
        { status: 409 },
      );
    }
    await logActivity(admin, 'test_submission_cancelled', `Cancelled test job ${found.job_number}; runs not yet sent were dropped.`);
    return NextResponse.json({ data: serializeJob(job) });
  }

  if (body?.action === 'resume') {
    if (body.confirm_simulation !== true) {
      return NextResponse.json(
        { error: 'Confirm that simulation mode is switched on in the automation before continuing.' },
        { status: 400 },
      );
    }
    const job = await resumeJob(found._id, admin.email);
    if (!job) {
      return NextResponse.json(
        { error: `Test job ${found.job_number} is not paused.` },
        { status: 409 },
      );
    }
    await logActivity(
      admin,
      'test_submission_resumed',
      `Resumed test job ${found.job_number} after: ${found.pause_reason || 'a pause'}`,
    );
    ensureJobRunner(job._id);
    return NextResponse.json({ data: serializeJob(job) });
  }

  return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
});

async function logActivity(admin, action, summary) {
  try {
    await AdminActivity.create({
      admin_id: admin.id,
      admin_email: admin.email,
      action,
      summary,
      changes: {},
    });
  } catch (error) {
    console.error('[test-submissions] could not log activity', error.message);
  }
}
