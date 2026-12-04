/**
 * The claimant documents the claim automation uploads to the state, and the
 * labels it files them under.
 *
 * Shared by /api/document-upload, which sends a filed claim's documents, and
 * Admin → Test Submissions, which sends the same documents inside a simulated
 * submission, so both always offer the automation the same set.
 */

// UserDocs fields, in the order the automation receives them.
export const AUTOMATION_DOC_FIELDS = [
  'signed_doc',
  'filled_agreement_doc',
  'proof_id',
  'ssn_id',
  'adress_proof',
  'brith_proof',
  'employee_proof',
  'claim_doc',
];

export const AUTOMATION_DOC_TYPES = {
  signed_doc: 'Digital Signature Form',
  filled_agreement_doc: 'Signed Agreement Form',
  agreement_doc: 'Agreement Document',
  proof_id: 'Government-issued Photo ID',
  ssn_id: 'Social Security Card or W2',
  adress_proof: 'Proof of Address (utility bill, bank statement)',
  brith_proof: 'Birth Certificate',
  employee_proof: 'Employment Records (if applicable)',
  claim_doc: 'Claim Form',
};

/** The original file name: uploads are stored as `<timestamp>-<name>`. */
export function documentFilename(key) {
  const base = String(key).split('/').pop() || String(key);
  const match = base.match(/^\d+-(.+)$/);
  return match ? match[1] : base;
}
