import UserDetails from '../models/userDetails.js';
import UserLogin from '../models/userLogin.js';
import { sendEmailTwilio } from './sendgrid.js';
import {
  CLAIMANT_STATUS_MESSAGES as STATUS_MESSAGES,
  caseStatusLabel,
  requiresClaimantAction,
} from './caseStatuses.js';

const LOG_PREFIX = '[case-status-email]';

/**
 * Email the claimant about a workflow status change.
 *
 * Never throws: a failed email must not undo a status update that has already
 * been saved. The result says whether it went out, and why not if it did not.
 *
 * @returns {Promise<{sent: boolean, to?: string, reason?: string}>}
 */
export async function sendCaseStatusEmail({ kase, status, note }) {
  try {
    const recipient = await resolveRecipient(kase);
    if (!recipient?.email) {
      console.error(`${LOG_PREFIX} no email on file`, {
        case_id: kase?.case_id || null,
      });
      return { sent: false, reason: 'missing_email' };
    }

    const label = caseStatusLabel(status) || status;
    const actionNeeded = requiresClaimantAction(status);
    const ref = kase.case_id ? ` ${kase.case_id}` : '';
    const subject = actionNeeded
      ? `Action needed on your claim${ref}: ${label}`
      : `Claim update${ref}: ${label}`;

    const message =
      STATUS_MESSAGES[status] || `Your claim status has been updated to "${label}".`;
    const trackUrl = `${appBaseUrl()}/track-claim`;

    const result = await sendEmailTwilio({
      to: recipient.email,
      subject,
      text: statusText({ name: recipient.name, caseId: kase.case_id, label, message, note, trackUrl }),
      html: statusHtml({ name: recipient.name, caseId: kase.case_id, label, message, note, trackUrl, actionNeeded }),
    });

    console.log(`${LOG_PREFIX} status email`, {
      case_id: kase.case_id || null,
      status,
      to: recipient.email,
      success: result?.success === true,
      reason: result?.reason || null,
    });

    return result?.success
      ? { sent: true, to: recipient.email }
      : { sent: false, to: recipient.email, reason: result?.reason || 'send_failed' };
  } catch (error) {
    console.error(`${LOG_PREFIX} failed`, error.message);
    return { sent: false, reason: 'error' };
  }
}

/**
 * The claimant's email: the details filed for this case first, then their
 * most recent details, then the address they sign in with.
 */
async function resolveRecipient(kase) {
  if (kase?._id) {
    const byCase = await UserDetails.findOne({ case_id: kase._id })
      .sort({ createdAt: -1 })
      .select('email_id legal_name')
      .lean();
    if (byCase?.email_id) return { email: byCase.email_id, name: byCase.legal_name };
  }

  if (!kase?.user_id) return null;

  const byUser = await UserDetails.findOne({ user_id: kase.user_id })
    .sort({ createdAt: -1 })
    .select('email_id legal_name')
    .lean();
  if (byUser?.email_id) return { email: byUser.email_id, name: byUser.legal_name };

  const login = await UserLogin.findOne({ user_id: kase.user_id })
    .select('userEmail')
    .lean();
  return login?.userEmail ? { email: login.userEmail, name: null } : null;
}

function appBaseUrl() {
  const configured =
    process.env.APP_BASE_URL ||
    process.env.BASE_URL ||
    process.env.NEXT_PUBLIC_BASE_URL ||
    'https://catchmycash.com';
  return configured.replace(/\/$/, '');
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function statusText({ name, caseId, label, message, note, trackUrl }) {
  return (
    `Hi ${name || 'there'},\n\n` +
    `Your claim status has been updated.\n\n` +
    (caseId ? `Case ID: ${caseId}\n` : '') +
    `New status: ${label}\n\n` +
    `${message}\n\n` +
    (note ? `Note from our team:\n${note}\n\n` : '') +
    `Track your claim: ${trackUrl}\n\n` +
    `The CatchMyCash Team`
  );
}

/** Same plain, red-accented style as the other claimant emails. */
function statusHtml({ name, caseId, label, message, note, trackUrl, actionNeeded }) {
  const row = (k, v, mono = false) => `
      <tr>
        <td style="padding:10px; border:1px solid #eaeaea; background:#f9fafb;"><strong>${k}</strong></td>
        <td style="padding:10px; border:1px solid #eaeaea;${mono ? ' font-family:monospace;' : ''}">${v}</td>
      </tr>`;

  return `
    <p>Hi ${escapeHtml(name || 'there')},</p>
    <p>Your claim status has been updated.</p>
    <table style="width:100%; border-collapse:collapse; margin-top:16px;">
      ${caseId ? row('Case ID:', escapeHtml(caseId), true) : ''}
      ${row('New status:', `<strong style="color:${actionNeeded ? '#B45309' : '#E1261C'};">${escapeHtml(label)}</strong>`)}
    </table>
    <p style="margin-top:20px;">${escapeHtml(message)}</p>
    ${
      note
        ? `<div style="margin-top:16px; padding:12px 14px; border-left:3px solid #E1261C; background:#FCF7F6;">
        <p style="margin:0 0 6px; font-size:12px; color:#888888; text-transform:uppercase; letter-spacing:0.04em;">Note from our team</p>
        <p style="margin:0; color:#0A0A0A; white-space:pre-line;">${escapeHtml(note)}</p>
      </div>`
        : ''
    }
    <p style="margin-top:20px;">
      <a href="${trackUrl}" style="color:#E1261C; text-decoration:none; font-weight:bold;">
        Track Your Claim
      </a>
    </p>
    <p style="margin-top:20px; color:#4A4A4A;">The CatchMyCash Team</p>
  `;
}
