/**
 * The request the claim automation receives for a claim submission.
 *
 * Built here for both of its callers: the claim form (UserInformation.jsx),
 * which files real claims, and Admin → Test Submissions, which replays John Doe
 * claims through the same automation in simulation mode. A test only proves
 * something if it sends exactly what a real claim sends, so neither caller
 * assembles the request on its own.
 */

// Every filing gives the state this address rather than the claimant's own.
export const FILING_EMAIL = 'help@mail.catchmycash.com';

// What the claim form preselects. The answer is sent to the automation but not
// saved with the claim, so a replayed claim falls back to it.
export const DEFAULT_CLAIMANT_RELATIONSHIP = 'MYSELF';

/**
 * @param {object} args
 * @param {string} args.userId       The claimant's UserInformation id.
 * @param {string[]} args.propertyIds  The properties being claimed.
 * @param {object} args.claimant     As entered on the claim form:
 *   firstName, lastName, phone, ssn, dateOfBirth ("YYYY-MM-DD"), address,
 *   city, zipCode, claimantRelationship.
 * @param {object[]} [args.documents]  Documents for the automation to upload
 *   in the same run, as { key, url, filename, type }. Real claims send none:
 *   their documents follow later through /api/document-upload.
 * @returns {object}
 */
export function buildClaimSubmissionPayload({
  userId,
  propertyIds,
  claimant,
  documents = [],
}) {
  const [dobYear, dobMonth, dobDay] = String(claimant.dateOfBirth ?? '').split('-');

  return {
    userId,
    property_ids: propertyIds,
    form_data: {
      firstName: String(claimant.firstName ?? '').trim(),
      lastName: String(claimant.lastName ?? '').trim(),
      email: FILING_EMAIL,
      phone1: claimant.phone,
      taxID: claimant.ssn,
      dobMonth,
      dobDay,
      dobYear,
      address1: claimant.address,
      address2: '',
      city: claimant.city,
      state: 'CA',
      postalCode: claimant.zipCode,
      countryCode: 'USA',
      taxIdentifierType: 'Individual',
      sourceOfClaim: '1',
      assistedByFinder: false,
      claimantRelationship: claimant.claimantRelationship,
    },
    max_concurrent: 1,
    max_search_pages: 1,
    post_click_wait_secs: 10,
    enable_document_upload: documents.length > 0,
    claim_id_override: '',
    documents_to_upload: documents,
  };
}
