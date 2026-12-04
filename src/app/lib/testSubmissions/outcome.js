/**
 * Reading what the claim automation says about a test submission: its answer
 * to the request, and the reports it sends afterwards.
 *
 * The rules follow the ones the claim form applies to a real submission (see
 * isWholeSubmissionFailed / isFailedEntry in components/UserInformation.jsx),
 * so a test is judged the way a claimant's submission would be.
 */

const SUCCESS_STATUSES = new Set([
  'success',
  'succeeded',
  'successful',
  'completed',
  'complete',
  'done',
  'passed',
  'pass',
  'ok',
  'filed',
  'submitted',
  'simulated',
  'simulation_complete',
  'simulation_completed',
  'ready_to_submit',
  'stopped_before_submit',
]);

const FAILURE_STATUSES = new Set([
  'failed',
  'failure',
  'fail',
  'error',
  'errored',
  'rejected',
  'aborted',
  'cancelled',
  'canceled',
  'timeout',
  'timed_out',
  'not_found',
]);

// How the processor words a filed claim — the same pattern the claim form and
// /api/legalDetails read claim numbers from.
const CLAIM_FILED_MESSAGE = /claim\s+(\d+)\s+filed/i;

const REASON_KEYS = [
  'message',
  'error',
  'errorMessage',
  'errors',
  'reason',
  'detail',
  'details',
  'description',
  'upstream',
];

const REASON_MAX_LENGTH = 500;

export function normalizeStatus(value) {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
}

/** 'passed' | 'failed' | null when the status is progress or unknown. */
export function statusOutcome(value) {
  const status = normalizeStatus(value);
  if (!status) return null;
  if (SUCCESS_STATUSES.has(status)) return 'passed';
  if (FAILURE_STATUSES.has(status)) return 'failed';
  return null;
}

const isTrue = (value) => value === true || value === 'true';
const isFalse = (value) => value === false || value === 'false';

/** Readable text out of whatever shape a reason arrives in. */
export function readReason(value, depth = 0, seen = new Set()) {
  if (typeof value === 'string') {
    const text = value.trim();
    return text.startsWith('<') ? '' : text;
  }
  if (!value || typeof value !== 'object') return '';
  if (seen.has(value) || depth > 8) return '';
  seen.add(value);

  // FastAPI validation error: { loc: [...], msg }.
  if (!Array.isArray(value) && typeof value.msg === 'string' && value.msg.trim()) {
    const field = Array.isArray(value.loc)
      ? [...value.loc].reverse().find((part) => typeof part === 'string' && part.trim())
      : '';
    return field ? `${field}: ${value.msg.trim()}` : value.msg.trim();
  }

  if (Array.isArray(value)) {
    const parts = [];
    for (const item of value) {
      const part = readReason(item, depth + 1, seen).replace(/[.;]+$/, '');
      if (part && !parts.includes(part)) parts.push(part);
    }
    return parts.join('; ');
  }

  for (const key of REASON_KEYS) {
    const part = readReason(value[key], depth + 1, seen);
    if (part) return part;
  }
  return '';
}

export function clip(text, length = REASON_MAX_LENGTH) {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim();
  return value.length > length ? `${value.slice(0, length - 1)}…` : value;
}

/** True when the sender says it ran in simulation mode. */
export function confirmsSimulation(body) {
  if (!body || typeof body !== 'object') return false;
  return (
    isTrue(body.simulation) ||
    isTrue(body.simulated) ||
    isTrue(body.dry_run) ||
    /simulat/i.test(String(body.mode ?? '')) ||
    isTrue(body.test_run?.simulation)
  );
}

const propertyIdOf = (entry) =>
  String(entry?.property_id ?? entry?.propertyId ?? entry?.PropertyId ?? '').trim();

const claimIdOf = (entry) => {
  const direct = String(entry?.claim_id ?? entry?.claimId ?? entry?.ClaimId ?? '').trim();
  if (direct) return direct;
  const match = String(entry?.message ?? '').match(CLAIM_FILED_MESSAGE);
  return match ? match[1] : '';
};

/** How one per-property entry turned out: 'passed' | 'failed' | 'pending'. */
export function entryOutcome(entry) {
  if (!entry || typeof entry !== 'object') return 'pending';
  if (isTrue(entry.success)) return 'passed';
  if (isFalse(entry.success)) return 'failed';
  const byStatus = statusOutcome(entry.status ?? entry.state ?? entry.result);
  if (byStatus) return byStatus;
  if (CLAIM_FILED_MESSAGE.test(String(entry.message ?? ''))) return 'passed';
  if (isTrue(entry.simulated)) return 'passed';
  return 'pending';
}

/** The per-property entries of an answer, normalised. */
export function readResults(body) {
  const entries = Array.isArray(body?.results) ? body.results : [];
  return entries
    .filter((entry) => entry && typeof entry === 'object')
    .map((entry) => ({
      property_id: propertyIdOf(entry),
      outcome: entryOutcome(entry),
      status: clip(entry.status ?? '', 60),
      claim_id: claimIdOf(entry),
      message: clip(readReason(entry) || ''),
      updated_at: new Date(),
    }));
}

/**
 * Did the automation report a claim as filed? A simulated run stops before the
 * final Submit, so it never should.
 */
export function suggestsFiling(body, results = []) {
  if (!body || typeof body !== 'object') return false;
  const said = [body.message, body.status, ...results.map((r) => r.message)]
    .map((value) => String(value ?? ''))
    .join(' ');
  if (CLAIM_FILED_MESSAGE.test(said)) return true;
  const filedStatus = (value) => ['submitted', 'filed'].includes(normalizeStatus(value));
  if (filedStatus(body.status)) return true;
  return results.some((r) => filedStatus(r.status));
}

/**
 * Fold new per-property results into the ones a run already has. A settled
 * result is not unsettled by a later "pending"; entries that name no property
 * stand on their own.
 */
export function mergeResults(current = [], incoming = []) {
  const named = incoming.filter((r) => r.property_id);
  const unnamed = incoming.filter((r) => !r.property_id);
  // Nothing to match on: the automation's own list is the best account.
  if (named.length === 0 && unnamed.length > 0) return unnamed;

  const byProperty = new Map(current.map((r) => [r.property_id, r]));
  for (const result of named) {
    const previous = byProperty.get(result.property_id);
    if (previous && previous.outcome !== 'pending' && result.outcome === 'pending') {
      continue;
    }
    byProperty.set(result.property_id, {
      ...previous,
      ...result,
      claim_id: result.claim_id || previous?.claim_id || '',
      message: result.message || previous?.message || '',
    });
  }
  return [...byProperty.values(), ...unnamed];
}

/** Overall status from the per-property outcomes. */
export function aggregateResults(results) {
  const passed = results.filter((r) => r.outcome === 'passed').length;
  const failed = results.filter((r) => r.outcome === 'failed').length;
  const pending = results.length - passed - failed;
  if (pending > 0) return passed + failed > 0 ? 'processing' : 'awaiting';
  if (failed === 0) return 'passed';
  return passed === 0 ? 'failed' : 'partial';
}

// The claim form's rule: nothing was filed when the counters say so, or when a
// 200 only says success: false / status: failed.
function wholeSubmissionFailed(body) {
  const succeeded = Number(body.succeeded);
  if (Number(body.failed) > 0 && succeeded === 0) return true;
  const saysFailed =
    isFalse(body.success) || normalizeStatus(body.status) === 'failed';
  return saysFailed && !(succeeded > 0);
}

/**
 * What the automation's answer to the request means for the run.
 *
 * @param {object} args
 * @param {boolean} args.ok          HTTP 2xx
 * @param {number} args.httpStatus
 * @param {*} args.body              Parsed JSON, a string, or null
 * @returns {{ status: string, message: string, results: object[],
 *   taskId: string, pollUrl: string, simulation: boolean, filing: boolean }}
 */
export function classifyResponse({ ok, httpStatus, body }) {
  const object = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  const results = readResults(object);
  const taskId = String(
    object.task_id ?? object.taskId ?? object.claim_process_task_id ?? '',
  ).trim();
  const pollUrl = String(object.poll_url ?? '').trim();
  const simulation = confirmsSimulation(object);
  const filing = suggestsFiling(object, results);
  const reason = clip(readReason(body));
  const text = typeof body === 'string' ? body.trim() : '';
  const webPage = text.startsWith('<');

  if (!ok) {
    // A refusal the automation explained (in JSON) is its verdict on the
    // submission; an error page or a bare status says nothing about it.
    const explained = !!reason && !text;
    let message = reason;
    if (!explained) {
      message = webPage
        ? `The automation answered HTTP ${httpStatus} with an error page.`
        : text
          ? `The automation answered HTTP ${httpStatus}: ${clip(text, 200)}`
          : `The automation answered HTTP ${httpStatus} without saying why.`;
    }
    return {
      status: explained ? 'failed' : 'error',
      message,
      results,
      taskId,
      pollUrl,
      simulation,
      filing,
    };
  }

  // A success status with a web page or plain text is not the automation's
  // API answering (a wrong address, a proxy, a login page).
  if (text) {
    return {
      status: 'error',
      message: webPage
        ? `Got a web page instead of the automation's JSON answer (HTTP ${httpStatus}). Check the automation address.`
        : `The automation's answer was not JSON (HTTP ${httpStatus}): ${clip(text, 200)}`,
      results: [],
      taskId: '',
      pollUrl: '',
      simulation: false,
      filing: false,
    };
  }

  let status;
  if (results.length > 0) {
    status = aggregateResults(results);
  } else if (wholeSubmissionFailed(object)) {
    status = 'failed';
  } else {
    const succeeded = Number(object.succeeded);
    const failed = Number(object.failed);
    const byStatus = statusOutcome(object.status ?? object.task_status ?? object.state);
    if (succeeded > 0 && failed > 0) status = 'partial';
    else if (succeeded > 0 || isTrue(object.success) || byStatus === 'passed') status = 'passed';
    else if (byStatus === 'failed') status = 'failed';
    // Accepted with nothing final to say: the result comes by report.
    else status = 'awaiting';
  }

  let message = reason;
  if (status === 'awaiting' && !message) {
    message = taskId
      ? `Accepted as task ${taskId}; waiting for the automation's report.`
      : "Accepted; waiting for the automation's report.";
  }

  return { status, message, results, taskId, pollUrl, simulation, filing };
}

/**
 * What one report from the automation says: 'passed' | 'failed' | null for
 * progress.
 */
export function notificationOutcome(body) {
  if (isTrue(body.success)) return 'passed';
  if (isFalse(body.success)) return 'failed';
  const byStatus = statusOutcome(body.status ?? body.state ?? body.result ?? body.event);
  if (byStatus) return byStatus;
  // The existing webhook's reports are failures by definition: it only ever
  // sends "there was an issue" mail.
  if (!body.status && (body.errorMessage || body.error)) return 'failed';
  return null;
}

/** The properties a report is about, if it names any. */
export function notificationProperties(body) {
  const single = propertyIdOf(body);
  if (single) return [{ property_id: single, claim_id: claimIdOf(body) }];
  const list = Array.isArray(body.properties)
    ? body.properties
    : body.properties && typeof body.properties === 'object'
      ? [body.properties]
      : [];
  return list
    .map((entry) => ({ property_id: propertyIdOf(entry), claim_id: claimIdOf(entry) }))
    .filter((entry) => entry.property_id);
}

export const notificationStage = (body) =>
  clip(body.stage ?? body.step ?? body.phase ?? body.process ?? '', 80);

export const notificationMessage = (body) =>
  clip(
    readReason({
      message: body.message,
      errorMessage: body.errorMessage,
      error: body.error,
      detail: body.detail,
    }) ||
      (typeof body.subject === 'string' ? body.subject : ''),
  );
