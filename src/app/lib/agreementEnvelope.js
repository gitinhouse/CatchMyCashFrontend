import { createAuthenticatedDocuSignClient } from './docusignClient.js';
import UserCases from '../models/userCases.js';

/**
 * Read, resend and void the agreement envelope from the admin console.
 *
 * DocuSign is the source of truth for where the signing stands; what is stored
 * on the case is only the last answer it gave, so the panel asks again rather
 * than trusting a stale copy.
 */

/** Envelope states after which nothing more can happen. */
export const FINAL_ENVELOPE_STATUSES = ['completed', 'declined', 'voided'];

/** DocuSign envelope ids are GUIDs. Checked before anything is sent to it. */
export function isEnvelopeId(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    String(value || '').trim(),
  );
}

/**
 * The envelope's status and each recipient's progress.
 *
 * @returns {Promise<{status: string, sent_at: ?string, completed_at: ?string,
 *   voided_at: ?string, voided_reason: string, notary_in_envelope: boolean,
 *   recipients: object[]}>}
 */
export async function getEnvelopeSummary(envelopeId) {
  const { envelopesApi, accountId } = await createAuthenticatedDocuSignClient();

  const [envelope, recipients] = await Promise.all([
    envelopesApi.getEnvelope(accountId, envelopeId),
    envelopesApi.listRecipients(accountId, envelopeId),
  ]);

  const people = [
    ...(recipients?.signers || []).map((r) => toRecipient(r, 'Signer')),
    ...(recipients?.notaries || []).map((r) => toRecipient(r, 'Notary')),
  ];

  return {
    status: envelope?.status || 'unknown',
    sent_at: envelope?.sentDateTime || null,
    completed_at: envelope?.completedDateTime || null,
    voided_at: envelope?.voidedDateTime || null,
    voided_reason: envelope?.voidedReason || '',
    status_changed_at: envelope?.statusChangedDateTime || null,
    notary_in_envelope: (recipients?.notaries || []).length > 0,
    recipients: people,
  };
}

/** Save what DocuSign last said on the case, so lists can show it without asking again. */
export async function rememberEnvelopeStatus(caseId, summary) {
  const set = {
    'agreement_envelope.status': summary.status,
    'agreement_envelope.status_checked_at': new Date(),
  };
  if (summary.completed_at) {
    set['agreement_envelope.completed_at'] = new Date(summary.completed_at);
  }
  if (summary.voided_at) {
    set['agreement_envelope.voided_at'] = new Date(summary.voided_at);
    set['agreement_envelope.voided_reason'] = summary.voided_reason || '';
  }
  await UserCases.updateOne({ _id: caseId }, { $set: set });
}

/** Send the signing notifications again to whoever has not finished yet. */
export async function resendEnvelope(envelopeId) {
  const { envelopesApi, accountId } = await createAuthenticatedDocuSignClient();
  await envelopesApi.update(accountId, envelopeId, {
    resendEnvelope: 'true',
    envelope: {},
  });
}

/** Cancel the envelope. DocuSign tells the recipients it was voided. */
export async function voidEnvelope(envelopeId, reason) {
  const { envelopesApi, accountId } = await createAuthenticatedDocuSignClient();
  await envelopesApi.update(accountId, envelopeId, {
    envelope: { status: 'voided', voidedReason: reason },
  });
}

/** DocuSign's error text, which is in the response body rather than the message. */
export function docuSignErrorMessage(err) {
  const body = err?.response?.body || err?.response?.data || null;
  return (
    body?.message ||
    body?.errorCode ||
    body?.error_description ||
    err?.message ||
    'DocuSign request failed'
  );
}

function toRecipient(r, role) {
  return {
    role,
    recipient_id: r?.recipientId || null,
    name: r?.name || '',
    email: r?.email || '',
    status: r?.status || 'unknown',
    delivered_at: r?.deliveredDateTime || null,
    signed_at: r?.signedDateTime || null,
    declined_reason: r?.declinedReason || '',
  };
}
