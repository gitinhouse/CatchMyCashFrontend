import { NextResponse } from 'next/server';
import connectToDatabase from '../../../../../lib/mongodb';
import UserCases from '../../../../../models/userCases';
import AdminActivity from '../../../../../models/adminActivity';
import { withAdmin } from '../../../../../lib/adminAuth';
import { toObjectId } from '../../../../../lib/adminQueries';
import { getCaseClaimAmount } from '../../../../../lib/caseClaimAmount';
import {
  NOTARY_AMOUNT_THRESHOLD,
  requiresNotary,
} from '../../../../../lib/notary';
import {
  FINAL_ENVELOPE_STATUSES,
  docuSignErrorMessage,
  getEnvelopeSummary,
  isEnvelopeId,
  resendEnvelope,
  voidEnvelope,
} from '../../../../../lib/agreementEnvelope';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const MAX_REASON_LENGTH = 200;

/** Resolve the `id` segment, which may be a Mongo _id, a case_id or a claim_id. */
async function loadCase(id) {
  const fields = '_id case_id claim_id user_id agreement_envelope';
  const oid = toObjectId(id);
  if (oid) {
    const byId = await UserCases.findById(oid).select(fields).lean();
    if (byId) return byId;
  }
  return UserCases.findOne({ $or: [{ case_id: id }, { claim_id: id }] })
    .select(fields)
    .lean();
}

/** Save what DocuSign last said, so lists and the next visit start from it. */
async function rememberStatus(caseId, summary) {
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

async function buildState(found) {
  const { amount, propertyCount, rowCount } = await getCaseClaimAmount(found._id);
  const stored = found.agreement_envelope || {};

  let live = null;
  let docusignError = null;

  if (stored.envelope_id) {
    try {
      live = await getEnvelopeSummary(stored.envelope_id);
      await rememberStatus(found._id, live);
    } catch (err) {
      docusignError = docuSignErrorMessage(err);
      console.error('[admin/notary] status lookup failed:', docusignError);
    }
  }

  return {
    threshold: NOTARY_AMOUNT_THRESHOLD,
    claim_amount: amount,
    property_count: propertyCount,
    amount_unavailable: propertyCount > 0 && rowCount === 0,
    notary_required: requiresNotary(amount),
    notary_enabled:
      String(process.env.DOCUSIGN_NOTARY_ENABLED || '').toLowerCase() === 'true',
    envelope: stored.envelope_id
      ? {
          envelope_id: stored.envelope_id,
          notary_required: !!stored.notary_required,
          claim_amount: stored.claim_amount ?? null,
          sent_at: stored.sent_at || null,
          linked_by: stored.linked_by || '',
          // Live answer when DocuSign replied, otherwise the last saved one.
          status: live?.status || stored.status || 'unknown',
          status_checked_at: live ? new Date() : stored.status_checked_at || null,
          completed_at: live?.completed_at || stored.completed_at || null,
          voided_at: live?.voided_at || stored.voided_at || null,
          voided_reason: live?.voided_reason || stored.voided_reason || '',
          notary_in_envelope: live ? live.notary_in_envelope : !!stored.notary_required,
          recipients: live?.recipients || [],
          is_final: FINAL_ENVELOPE_STATUSES.includes(live?.status || stored.status),
        }
      : null,
    docusign_error: docusignError,
  };
}

/** Notary decision for the case and, when there is one, its envelope's live status. */
export const GET = withAdmin(async (req, ctx) => {
  const { id } = await ctx.params;
  await connectToDatabase();

  const found = await loadCase(id);
  if (!found) {
    return NextResponse.json({ error: 'Case not found' }, { status: 404 });
  }

  return NextResponse.json({ data: await buildState(found) });
});

/**
 * Act on the agreement envelope.
 *
 * body.action:
 *   - "resend": send DocuSign's signing notifications again
 *   - "void":   cancel the envelope (body.reason required) so a new one can be sent
 *   - "link":   attach an envelope sent before envelopes were recorded (body.envelope_id)
 */
export const POST = withAdmin(async (req, ctx, admin) => {
  const { id } = await ctx.params;
  const body = await req.json().catch(() => ({}));
  const action = String(body.action || '');

  await connectToDatabase();
  const found = await loadCase(id);
  if (!found) {
    return NextResponse.json({ error: 'Case not found' }, { status: 404 });
  }

  const audit = (activity, summary) =>
    AdminActivity.create({
      admin_id: admin.id,
      admin_email: admin.email,
      action: activity,
      summary: summary.slice(0, 500),
      case_id: found._id,
      case_number: found.case_id,
      user_id: found.user_id || null,
    }).catch((error) =>
      console.error('[admin/notary] audit failed:', error.message),
    );

  try {
    if (action === 'link') {
      const envelopeId = String(body.envelope_id || '').trim();
      if (!isEnvelopeId(envelopeId)) {
        return NextResponse.json(
          { error: 'That does not look like a DocuSign envelope ID' },
          { status: 400 },
        );
      }

      // Confirms the envelope exists in this DocuSign account before saving it.
      const summary = await getEnvelopeSummary(envelopeId);
      const { amount } = await getCaseClaimAmount(found._id);

      await UserCases.updateOne(
        { _id: found._id },
        {
          $set: {
            agreement_envelope: {
              envelope_id: envelopeId,
              notary_required: summary.notary_in_envelope,
              claim_amount: amount,
              status: summary.status,
              sent_at: summary.sent_at ? new Date(summary.sent_at) : null,
              status_checked_at: new Date(),
              completed_at: summary.completed_at ? new Date(summary.completed_at) : null,
              voided_at: summary.voided_at ? new Date(summary.voided_at) : null,
              voided_reason: summary.voided_reason || '',
              linked_by: admin.email,
            },
          },
        },
      );
      await audit(
        'notary_envelope_linked',
        `Case ${found.case_id}: linked DocuSign envelope ${envelopeId} (${summary.status})`,
      );
    } else if (action === 'resend' || action === 'void') {
      const envelopeId = found.agreement_envelope?.envelope_id;
      if (!envelopeId) {
        return NextResponse.json(
          { error: 'This case has no agreement envelope yet' },
          { status: 400 },
        );
      }

      const current = await getEnvelopeSummary(envelopeId);
      if (FINAL_ENVELOPE_STATUSES.includes(current.status)) {
        await rememberStatus(found._id, current);
        return NextResponse.json(
          { error: `The envelope is already ${current.status}` },
          { status: 409 },
        );
      }

      if (action === 'resend') {
        await resendEnvelope(envelopeId);
        await audit(
          'notary_envelope_resent',
          `Case ${found.case_id}: resent DocuSign envelope ${envelopeId}`,
        );
      } else {
        const reason = String(body.reason || '').trim();
        if (!reason) {
          return NextResponse.json(
            { error: 'A reason is required to void the envelope' },
            { status: 400 },
          );
        }
        if (reason.length > MAX_REASON_LENGTH) {
          return NextResponse.json(
            { error: `Reason is too long (max ${MAX_REASON_LENGTH} characters)` },
            { status: 400 },
          );
        }
        await voidEnvelope(envelopeId, reason);
        await audit(
          'notary_envelope_voided',
          `Case ${found.case_id}: voided DocuSign envelope ${envelopeId} — ${reason}`,
        );
      }
    } else {
      return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
    }
  } catch (err) {
    const message = docuSignErrorMessage(err);
    console.error(`[admin/notary] ${action} failed:`, message);
    return NextResponse.json({ error: `DocuSign: ${message}` }, { status: 502 });
  }

  const refreshed = await loadCase(found._id.toString());
  return NextResponse.json({ data: await buildState(refreshed) });
});
