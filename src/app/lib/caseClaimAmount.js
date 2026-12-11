import UserCases from '../models/userCases.js';
import UserProperty from '../models/userProperty.js';
import { totalClaimAmount } from './notary.js';

/**
 * The dollar total of a case, which is what decides notarisation.
 *
 * Summed from the stored property rows rather than trusted from the browser:
 * the envelope is a legal document and the claim's value is the server's fact.
 * Rows are matched the way the case page matches them — by case_id, or for
 * legacy rows without one, by owner and the property ids the case submitted.
 *
 * Shared by the agreement route (which decides whether to add a notary) and
 * the admin notary panel (which shows that same decision).
 */
export async function getCaseClaimAmount(caseObjectId) {
  if (!caseObjectId) return { amount: 0, propertyCount: 0, rowCount: 0 };

  const kase = await UserCases.findById(caseObjectId)
    .select('user_id property_ids')
    .lean();
  if (!kase) return { amount: 0, propertyCount: 0, rowCount: 0 };

  const propertyIds = Array.isArray(kase.property_ids) ? kase.property_ids : [];

  const rows = await UserProperty.find({
    $or: [
      { case_id: kase._id },
      ...(propertyIds.length
        ? [
            {
              case_id: null,
              user_id: kase.user_id,
              property_id: { $in: propertyIds },
            },
          ]
        : []),
    ],
  })
    .select('amount')
    .lean();

  return {
    amount: totalClaimAmount(rows),
    propertyCount: propertyIds.length,
    rowCount: rows.length,
  };
}
