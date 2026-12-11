import { NextResponse } from 'next/server';
import connectToDatabase from '../../../lib/mongodb';
import UserCases from '../../../models/userCases';
import { withAdmin } from '../../../lib/adminAuth';
import { NOTARY_AMOUNT_THRESHOLD } from '../../../lib/notary';
import {
  FINAL_ENVELOPE_STATUSES,
  docuSignErrorMessage,
  getEnvelopeSummary,
  rememberEnvelopeStatus,
} from '../../../lib/agreementEnvelope';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** Most envelopes one "Refresh statuses" press asks DocuSign about. */
const REFRESH_LIMIT = 25;

/**
 * Where the signing stands, grouped for the filter chips. Read from the last
 * status saved on the case — the list never calls DocuSign per row.
 */
const BUCKETS = {
  no_envelope: 'Not sent yet',
  waiting: 'Waiting for signing',
  completed: 'Completed',
  cancelled: 'Declined / voided',
};

function bucketFor(status) {
  if (!status) return 'no_envelope';
  if (status === 'completed') return 'completed';
  if (status === 'declined' || status === 'voided') return 'cancelled';
  return 'waiting';
}

/**
 * Every case that needs a notary: its claim total is at or over the
 * threshold, or its agreement was already sent with a notary.
 *
 * The total is summed the same way the agreement step sums it — by case_id,
 * or for legacy rows without one, by owner and the case's property ids.
 */
async function loadNotaryCases() {
  return UserCases.aggregate([
    {
      $lookup: {
        from: 'userproperties',
        let: {
          caseId: '$_id',
          userId: '$user_id',
          propertyIds: { $ifNull: ['$property_ids', []] },
        },
        pipeline: [
          {
            $match: {
              $expr: {
                $or: [
                  { $eq: ['$case_id', '$$caseId'] },
                  {
                    $and: [
                      { $eq: [{ $ifNull: ['$case_id', null] }, null] },
                      { $eq: ['$user_id', '$$userId'] },
                      { $in: ['$property_id', '$$propertyIds'] },
                    ],
                  },
                ],
              },
            },
          },
          { $project: { amount: 1 } },
        ],
        as: 'props',
      },
    },
    {
      $addFields: {
        claim_total: { $sum: '$props.amount' },
        property_count: { $size: '$props' },
      },
    },
    {
      $match: {
        $or: [
          { claim_total: { $gte: NOTARY_AMOUNT_THRESHOLD } },
          { 'agreement_envelope.notary_required': true },
        ],
      },
    },
    {
      $lookup: {
        from: 'userdetails',
        let: { caseId: '$_id', userId: '$user_id' },
        pipeline: [
          {
            $match: {
              $expr: {
                $or: [
                  { $eq: ['$case_id', '$$caseId'] },
                  {
                    $and: [
                      { $eq: [{ $ifNull: ['$case_id', null] }, null] },
                      { $eq: ['$user_id', '$$userId'] },
                    ],
                  },
                ],
              },
            },
          },
          { $sort: { createdAt: -1 } },
          { $limit: 1 },
          { $project: { legal_name: 1, email_id: 1 } },
        ],
        as: 'details',
      },
    },
    { $sort: { createdAt: -1 } },
    {
      $project: {
        case_id: 1,
        claim_id: 1,
        case_status: 1,
        createdAt: 1,
        claim_total: 1,
        property_count: 1,
        agreement_envelope: 1,
        details: { $arrayElemAt: ['$details', 0] },
      },
    },
  ]);
}

function toRow(doc) {
  const env = doc.agreement_envelope?.envelope_id ? doc.agreement_envelope : null;
  return {
    _id: String(doc._id),
    case_id: doc.case_id,
    claim_id: doc.claim_id || null,
    case_status: doc.case_status || null,
    created_at: doc.createdAt,
    claim_total: doc.claim_total || 0,
    property_count: doc.property_count || 0,
    applicant: {
      name: doc.details?.legal_name || null,
      email: doc.details?.email_id || null,
    },
    envelope: env
      ? {
          envelope_id: env.envelope_id,
          status: env.status || 'unknown',
          notary_in_envelope: !!env.notary_required,
          sent_at: env.sent_at || null,
          completed_at: env.completed_at || null,
          status_checked_at: env.status_checked_at || null,
        }
      : null,
    bucket: bucketFor(env?.status),
  };
}

/** Notary cases, filtered by signing stage and search, with a count per stage. */
export const GET = withAdmin(async (req) => {
  const { searchParams } = new URL(req.url);
  const bucket = BUCKETS[searchParams.get('bucket')] ? searchParams.get('bucket') : '';
  const search = (searchParams.get('search') || '').trim().toLowerCase();
  const page = Math.max(parseInt(searchParams.get('page'), 10) || 1, 1);
  const limit = Math.min(Math.max(parseInt(searchParams.get('limit'), 10) || 25, 1), 100);

  await connectToDatabase();
  const rows = (await loadNotaryCases()).map(toRow);

  const searched = search
    ? rows.filter((r) =>
        [r.case_id, r.claim_id, r.applicant.name, r.applicant.email, r.envelope?.envelope_id]
          .filter(Boolean)
          .some((v) => String(v).toLowerCase().includes(search)),
      )
    : rows;

  const counts = Object.keys(BUCKETS).map((key) => ({
    key,
    label: BUCKETS[key],
    count: searched.filter((r) => r.bucket === key).length,
  }));

  const filtered = bucket ? searched.filter((r) => r.bucket === bucket) : searched;
  const total = filtered.length;
  const totalPages = Math.max(Math.ceil(total / limit), 1);
  const safePage = Math.min(page, totalPages);

  return NextResponse.json({
    data: filtered.slice((safePage - 1) * limit, safePage * limit),
    page: safePage,
    limit,
    total,
    totalPages,
    counts,
    all_count: searched.length,
    threshold: NOTARY_AMOUNT_THRESHOLD,
    notary_enabled:
      String(process.env.DOCUSIGN_NOTARY_ENABLED || '').toLowerCase() === 'true',
  });
});

/**
 * Ask DocuSign for the latest status of envelopes that are still open,
 * oldest-checked first, so repeated presses work through a long list.
 */
export const POST = withAdmin(async (req) => {
  const body = await req.json().catch(() => ({}));
  if (body.action !== 'refresh') {
    return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
  }

  await connectToDatabase();

  const open = await UserCases.find({
    'agreement_envelope.envelope_id': { $nin: [null, ''] },
    'agreement_envelope.status': { $nin: FINAL_ENVELOPE_STATUSES },
  })
    .sort({ 'agreement_envelope.status_checked_at': 1 })
    .limit(REFRESH_LIMIT)
    .select('_id case_id agreement_envelope.envelope_id')
    .lean();

  let updated = 0;
  const failed = [];

  for (const kase of open) {
    try {
      const summary = await getEnvelopeSummary(kase.agreement_envelope.envelope_id);
      await rememberEnvelopeStatus(kase._id, summary);
      updated += 1;
    } catch (err) {
      failed.push({ case_id: kase.case_id, error: docuSignErrorMessage(err) });
    }
  }

  if (failed.length) {
    console.error('[admin/notary] refresh failures:', JSON.stringify(failed));
  }

  return NextResponse.json({ checked: open.length, updated, failed });
});
