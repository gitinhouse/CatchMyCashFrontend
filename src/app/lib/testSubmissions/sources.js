import mongoose from 'mongoose';
import UserCases from '../../models/userCases';
import UserDetails from '../../models/userDetails';
import UserDocs from '../../models/userDocs';
import UserProperty from '../../models/userProperty';
import User from '../../models/UserInformation';
import {
  buildClaimSubmissionPayload,
  DEFAULT_CLAIMANT_RELATIONSHIP,
} from '../claimSubmissionPayload';
import {
  AUTOMATION_DOC_FIELDS,
  AUTOMATION_DOC_TYPES,
  documentFilename,
} from '../automationDocuments';
import { resolveDocumentUrl } from '../documentUrls';

/**
 * The claims a test may replay, and the submission each one makes.
 *
 * Only claims filed under the name John Doe qualify. That is the line between
 * test data and real claimants, so it is checked again at the moment each
 * submission is built, not only when the admin picks the claims.
 */

export const TEST_CLAIMANT_NAME = 'John Doe';

const collapse = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();

export function isTestClaimantName(name) {
  return collapse(name).toLowerCase() === TEST_CLAIMANT_NAME.toLowerCase();
}

// Signed links are handed to the automation, which may take a while to get to
// the upload step; a day matches /api/document-upload.
const DOCUMENT_LINK_SECONDS = 86_400;

const NO_CASE = { $in: [null] };

/**
 * The records a claim was filed with. UserDetails / UserDocs / UserProperty
 * predate cases, so older rows carry no case_id and are matched on the user
 * instead — the same fallback the admin case view uses.
 */
async function loadClaimMaterial(caseDoc) {
  const caseId = caseDoc._id;
  const userId = caseDoc.user_id;
  const propertyIds = (caseDoc.property_ids || []).map(String).filter(Boolean);

  const latest = { sort: { createdAt: -1 } };
  const [ownDetails, ownDocs, properties, info] = await Promise.all([
    UserDetails.findOne({ case_id: caseId }, null, latest).lean(),
    UserDocs.findOne({ case_id: caseId }, null, latest).lean(),
    UserProperty.find({
      $or: [
        { case_id: caseId },
        ...(userId && propertyIds.length
          ? [{ user_id: userId, case_id: NO_CASE, property_id: { $in: propertyIds } }]
          : []),
      ],
    }).lean(),
    userId ? User.findById(userId).lean() : null,
  ]);

  const details =
    ownDetails ||
    (userId
      ? await UserDetails.findOne({ user_id: userId, case_id: NO_CASE }, null, latest).lean()
      : null);
  const docs =
    ownDocs ||
    (userId
      ? await UserDocs.findOne({ user_id: userId, case_id: NO_CASE }, null, latest).lean()
      : null);

  return { caseDoc, details, docs, properties, info };
}

/** "YYYY-MM-DD", the shape the claim form submits, from what was stored. */
export function normalizeDateOfBirth(value) {
  const text = String(value ?? '').trim();
  if (!text) return '';
  const iso = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (iso) return `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`;
  const us = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (us) return `${us[3]}-${us[1].padStart(2, '0')}-${us[2].padStart(2, '0')}`;
  const date = new Date(text);
  return Number.isNaN(date.getTime()) ? '' : date.toISOString().slice(0, 10);
}

/**
 * First and last name as typed on the claim form. The form saves them joined
 * as the legal name; the searched name tells where to split it when it
 * matches, and otherwise the first word is the first name.
 */
function claimantNames(details, info) {
  const legal = collapse(details?.legal_name);
  const first = collapse(info?.first_name);
  const last = collapse(info?.last_name);

  if (legal && first && last && `${first} ${last}`.toLowerCase() === legal.toLowerCase()) {
    return { firstName: legal.slice(0, first.length), lastName: legal.slice(first.length + 1) };
  }
  if (legal) {
    const space = legal.indexOf(' ');
    return space > 0
      ? { firstName: legal.slice(0, space), lastName: legal.slice(space + 1) }
      : { firstName: legal, lastName: last };
  }
  return { firstName: first, lastName: last };
}

function claimantName(material) {
  return (
    collapse(material.details?.legal_name) ||
    collapse(`${material.info?.first_name || ''} ${material.info?.last_name || ''}`)
  );
}

function claimPropertyIds(material) {
  const fromCase = (material.caseDoc.property_ids || []).map(String).filter(Boolean);
  if (fromCase.length) return fromCase;
  return [...new Set(material.properties.map((p) => String(p.property_id)).filter(Boolean))];
}

function storedDocuments(docs) {
  if (!docs) return [];
  return AUTOMATION_DOC_FIELDS.filter(
    (field) => typeof docs[field] === 'string' && docs[field].trim(),
  ).map((field) => ({
    key: field,
    type: AUTOMATION_DOC_TYPES[field] || field,
    filename: documentFilename(docs[field].trim()),
  }));
}

/** What stops this claim from being submitted, if anything. */
function blockingProblems(material) {
  const problems = [];
  const d = material.details;
  if (!d) {
    problems.push('No claimant details are saved with this claim.');
    return problems;
  }
  const missing = [];
  if (!collapse(d.ssn_id)) missing.push('SSN');
  if (!normalizeDateOfBirth(d.date_of_birth)) missing.push('date of birth');
  if (!collapse(d.contact_no)) missing.push('phone');
  if (!collapse(d.address)) missing.push('address');
  if (!collapse(d.city)) missing.push('city');
  if (!collapse(d.zip_code)) missing.push('ZIP code');
  if (missing.length) problems.push(`Missing ${missing.join(', ')}.`);
  if (claimPropertyIds(material).length === 0) {
    problems.push('No properties are attached to this claim.');
  }
  return problems;
}

/** The claim as the admin page lists it. Never includes the SSN. */
function summarize(material) {
  const { caseDoc, details } = material;
  const propertyIds = claimPropertyIds(material);
  const documents = storedDocuments(material.docs);
  const problems = blockingProblems(material);
  const value = material.properties.reduce((sum, p) => sum + (Number(p.amount) || 0), 0);

  return {
    _id: String(caseDoc._id),
    case_number: caseDoc.case_id || '',
    user_id: caseDoc.user_id ? String(caseDoc.user_id) : null,
    claimant_name: claimantName(material),
    city: details?.city || '',
    created_at: caseDoc.createdAt || null,
    claim_status: caseDoc.claim_status || null,
    property_ids: propertyIds,
    property_count: propertyIds.length,
    total_value: value,
    documents,
    document_count: documents.length,
    problems,
    ready: problems.length === 0,
  };
}

/**
 * Every claim filed under the test claimant's name, newest first.
 *
 * @returns {Promise<object[]>} summaries, as `summarize` shapes them
 */
export async function findTestClaims({ limit = 200 } = {}) {
  const namePattern = { $regex: '^\\s*john\\s+doe\\s*$', $options: 'i' };
  const [detailRows, infoRows] = await Promise.all([
    UserDetails.find({ legal_name: namePattern }).select('user_id case_id').lean(),
    User.find({
      first_name: { $regex: '^\\s*john\\s*$', $options: 'i' },
      last_name: { $regex: '^\\s*doe\\s*$', $options: 'i' },
    })
      .select('_id')
      .lean(),
  ]);

  const caseIds = detailRows.map((row) => row.case_id).filter(Boolean);
  const userIds = [
    ...detailRows.map((row) => row.user_id),
    ...infoRows.map((row) => row._id),
  ].filter(Boolean);
  if (caseIds.length === 0 && userIds.length === 0) return [];

  const cases = await UserCases.find({
    $or: [{ _id: { $in: caseIds } }, { user_id: { $in: userIds } }],
  })
    .sort({ createdAt: -1 })
    .limit(limit)
    .lean();

  const materials = await Promise.all(cases.map(loadClaimMaterial));
  // A John Doe search can still have been filed under another name; the claim
  // is whoever it was filed for.
  return materials.filter((m) => isTestClaimantName(claimantName(m))).map(summarize);
}

function maskSsn(value) {
  const digits = String(value ?? '').replace(/\D/g, '');
  return digits.length >= 4 ? `***-**-${digits.slice(-4)}` : '***';
}

function withoutSignature(url) {
  const text = String(url ?? '');
  const query = text.indexOf('?');
  return query >= 0 ? `${text.slice(0, query)}?…` : text;
}

/** The request as it may be stored and shown: no SSN, no live links. */
export function redactPayload(payload) {
  const copy = JSON.parse(JSON.stringify(payload));
  if (copy.form_data && 'taxID' in copy.form_data) {
    copy.form_data.taxID = maskSsn(copy.form_data.taxID);
  }
  if (Array.isArray(copy.documents_to_upload)) {
    copy.documents_to_upload = copy.documents_to_upload.map((doc) => ({
      ...doc,
      url: withoutSignature(doc.url),
    }));
  }
  return copy;
}

async function signDocuments(docs) {
  const documents = [];
  const missing = [];
  if (!docs) return { documents, missing };

  for (const field of AUTOMATION_DOC_FIELDS) {
    const value = typeof docs[field] === 'string' ? docs[field].trim() : '';
    if (!value) continue;
    const { url, reason } = await resolveDocumentUrl(value, {
      field,
      expiresIn: DOCUMENT_LINK_SECONDS,
    });
    if (url) {
      documents.push({
        key: field,
        url,
        filename: documentFilename(value),
        type: AUTOMATION_DOC_TYPES[field] || field,
      });
    } else {
      missing.push({
        key: field,
        type: AUTOMATION_DOC_TYPES[field] || field,
        reason: describeLinkProblem(reason),
      });
    }
  }
  return { documents, missing };
}

/** resolveDocumentUrl's reason codes, in words an admin can act on. */
function describeLinkProblem(reason) {
  const code = String(reason || '').trim();
  if (code === 'BUCKET_NAME_or_AWS_REGION_not_configured') {
    return 'File storage (BUCKET_NAME, AWS_REGION) is not configured on this server.';
  }
  if (code === 'AGREEMENT_BUCKET_NAME_not_configured') {
    return 'Agreement storage (AGREEMENT_BUCKET_NAME) is not configured on this server.';
  }
  if (code === 'not_found_in_agreement_bucket') return 'The file is not in agreement storage.';
  if (code.startsWith('extension_server_responded_')) {
    return `The automation's file server answered HTTP ${code.slice('extension_server_responded_'.length)}.`;
  }
  if (code.startsWith('extension_server_unreachable')) {
    return "The automation's file server could not be reached.";
  }
  return code ? `No download link: ${code.replace(/_/g, ' ')}` : 'No download link could be made.';
}

/**
 * Build the submission for one test run from the claim as it is stored now.
 *
 * @param {string|object} caseId    The John Doe claim (UserCases _id).
 * @param {object} options
 * @param {boolean} options.includeDocuments
 * @param {object} options.testRun  Identifies the run to the automation.
 * @returns {Promise<{ payload: object, stored: object, propertyIds: string[],
 *   documents: object[], missing: object[], claimantName: string,
 *   caseNumber: string, userId: string }>}
 * @throws when the claim is gone, is not a John Doe claim, or is incomplete.
 */
export async function buildTestSubmission(caseId, { includeDocuments, testRun }) {
  const id = mongoose.Types.ObjectId.isValid(String(caseId)) ? caseId : null;
  const caseDoc = id ? await UserCases.findById(id).lean() : null;
  if (!caseDoc) throw new Error('The claim this run was drawn from no longer exists.');

  const material = await loadClaimMaterial(caseDoc);
  const name = claimantName(material);
  if (!isTestClaimantName(name)) {
    throw new Error(
      `Refused: claim ${caseDoc.case_id} is filed under "${name || 'no name'}", not ${TEST_CLAIMANT_NAME}.`,
    );
  }

  const problems = blockingProblems(material);
  if (problems.length) {
    throw new Error(`Claim ${caseDoc.case_id} cannot be submitted: ${problems.join(' ')}`);
  }

  const { documents, missing } = includeDocuments
    ? await signDocuments(material.docs)
    : { documents: [], missing: [] };

  const details = material.details;
  const propertyIds = claimPropertyIds(material);

  const payload = {
    ...buildClaimSubmissionPayload({
      userId: String(caseDoc.user_id),
      propertyIds,
      claimant: {
        ...claimantNames(details, material.info),
        phone: details.contact_no,
        ssn: details.ssn_id,
        dateOfBirth: normalizeDateOfBirth(details.date_of_birth),
        address: details.address,
        city: details.city,
        zipCode: details.zip_code,
        claimantRelationship: DEFAULT_CLAIMANT_RELATIONSHIP,
      },
      documents,
    }),
    // Test markers. The automation must stop before the final Submit when
    // `simulation` is true, and report on this run using `test_run_id`.
    simulation: true,
    test_mode: true,
    test_run_id: testRun.run_id,
    test_run: { ...testRun, simulation: true, stop_before_submit: true },
  };

  return {
    payload,
    stored: redactPayload(payload),
    propertyIds,
    documents: documents.map(({ key, type, filename }) => ({ key, type, filename })),
    missing,
    claimantName: name,
    caseNumber: caseDoc.case_id || '',
    userId: String(caseDoc.user_id),
  };
}
