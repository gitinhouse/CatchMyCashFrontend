import crypto from 'node:crypto';

/**
 * Settings for test submissions, all optional:
 *
 *   TEST_SUBMISSION_AUTOMATION_URL   Where test runs are sent. Defaults to
 *                                    EXTENSION_URL, the automation real claims
 *                                    use. Point it at a separate instance to
 *                                    keep tests off the production one.
 *   TEST_SUBMISSION_NOTIFY_URL       Where the automation should report on a
 *                                    test run. Defaults to this site's own
 *                                    /api/test-submissions/notify.
 *   TEST_SUBMISSION_TIMEOUT_SECONDS  How long to wait for the automation to
 *                                    answer one submission (default 600).
 *   TEST_SUBMISSION_WEBHOOK_SECRET   When set, reports must carry it in the
 *                                    X-Test-Submission-Secret header.
 */

export const MAX_RUNS_PER_JOB = 100;
export const MAX_CONCURRENCY = 5;
export const MAX_EVENTS_PER_RUN = 300;

export function automationBaseUrl() {
  const url =
    process.env.TEST_SUBMISSION_AUTOMATION_URL || process.env.EXTENSION_URL || '';
  return url.trim().replace(/\/+$/, '');
}

/** Host and port only, for display: the page never needs the full address. */
export function automationHost() {
  const base = automationBaseUrl();
  if (!base) return '';
  try {
    return new URL(base).host;
  } catch {
    return base.replace(/^https?:\/\//, '').split('/')[0];
  }
}

export function requestTimeoutMs() {
  const seconds = Number(process.env.TEST_SUBMISSION_TIMEOUT_SECONDS);
  return (Number.isFinite(seconds) && seconds > 0 ? seconds : 600) * 1000;
}

/**
 * The report address the automation is given for each run. Taken from the
 * request that started the job, so reports come back to the deployment that
 * holds the job.
 */
export function notifyUrlFor(req) {
  if (process.env.TEST_SUBMISSION_NOTIFY_URL) {
    return process.env.TEST_SUBMISSION_NOTIFY_URL.trim();
  }
  const headers = req.headers;
  const host = (headers.get('x-forwarded-host') || headers.get('host') || '')
    .split(',')[0]
    .trim();
  const proto = (headers.get('x-forwarded-proto') || '').split(',')[0].trim();
  if (!host) return '';
  const scheme = proto || (/^(localhost|127\.|\[::1\])/.test(host) ? 'http' : 'https');
  return `${scheme}://${host}/api/test-submissions/notify`;
}

export function newRunId() {
  return `tsr_${crypto.randomBytes(12).toString('hex')}`;
}

export function newJobNumber(now = new Date()) {
  const date = now.toISOString().slice(2, 10).replace(/-/g, '');
  const suffix = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `TS-${date}-${suffix}`;
}

/** The test-run id a report carries, if it carries one of ours. */
export function testRunIdFrom(body) {
  if (!body || typeof body !== 'object') return '';
  const candidates = [
    body.test_run_id,
    body.testRunId,
    body.test_run?.run_id,
    body.run_id,
  ];
  for (const value of candidates) {
    const text = String(value ?? '').trim();
    if (/^tsr_[0-9a-f]{24}$/.test(text)) return text;
  }
  return '';
}

/**
 * What the automation sent, kept as JSON text: stored as sent (an object key
 * Mongo would refuse cannot fail the save), but not without limit.
 */
export function capForStorage(value, maxChars = 8000) {
  if (value === undefined || value === null || value === '') return '';
  let text;
  try {
    text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  } catch {
    return '[could not be serialised]';
  }
  if (!text) return '';
  return text.length <= maxChars
    ? text
    : `${text.slice(0, maxChars)}\n… (${text.length - maxChars} more characters not kept)`;
}
