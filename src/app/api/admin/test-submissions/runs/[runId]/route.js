import { NextResponse } from 'next/server';
import { Types } from 'mongoose';
import connectToDatabase from '../../../../../lib/mongodb';
import { withAdmin } from '../../../../../lib/adminAuth';
import TestSubmissionRun from '../../../../../models/testSubmissionRun';
import { serializeRun } from '../../../../../lib/testSubmissions/jobs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** One test run in full: what was sent, what came back, every report. */
export const GET = withAdmin(async (req, ctx) => {
  const { runId } = await ctx.params;
  await connectToDatabase();

  const run = Types.ObjectId.isValid(runId)
    ? await TestSubmissionRun.findById(runId).lean()
    : await TestSubmissionRun.findOne({ run_id: String(runId) }).lean();
  if (!run) return NextResponse.json({ error: 'Test run not found' }, { status: 404 });

  return NextResponse.json({ data: serializeRun(run) });
});
