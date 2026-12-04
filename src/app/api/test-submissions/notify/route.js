import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import connectToDatabase from '../../../lib/mongodb';
import { findRunForReport, recordReport } from '../../../lib/testSubmissions/notifications';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Where the claim automation reports on a test submission (Admin → Test
 * Submissions). Each submission it receives carries `test_run_id` and this
 * address as `test_run.notify_url`.
 *
 * Body: JSON with `test_run_id` (or the `task_id` the automation answered
 * with), plus whatever it has to say — `status`, `stage`, `message`,
 * `property_id`, `claim_id`, `error_type`, `error_code`, `simulation`.
 * Everything sent is kept on the run.
 *
 * A report only ever changes the test run. Nobody is emailed and no case is
 * touched.
 */

function secretMatches(req) {
  const secret = process.env.TEST_SUBMISSION_WEBHOOK_SECRET;
  if (!secret) return true;
  const given = Buffer.from(req.headers.get('x-test-submission-secret') || '');
  const expected = Buffer.from(secret);
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

export async function POST(req) {
  if (!secretMatches(req)) {
    return NextResponse.json({ message: 'Missing or wrong X-Test-Submission-Secret' }, { status: 401 });
  }

  let body;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ message: 'Body must be JSON' }, { status: 400 });
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ message: 'Body must be a JSON object' }, { status: 400 });
  }

  await connectToDatabase();
  const run = await findRunForReport(body, { matchTaskId: true });
  if (!run) {
    return NextResponse.json(
      { message: 'No test run matches this report. Send the test_run_id the submission carried.' },
      { status: 404 },
    );
  }

  const recorded = await recordReport(run, body, 'notify');
  return NextResponse.json({
    ok: true,
    test_run_id: run.run_id,
    sequence: run.sequence,
    run_status: recorded?.status || run.status,
  });
}
