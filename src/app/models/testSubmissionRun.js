import mongoose from 'mongoose';

/**
 * One test submission: a John Doe claim sent to the claim automation in
 * simulation mode, with everything the automation said about it.
 *
 * Nothing here touches the claim it was built from. The claim's own case,
 * details and documents are read, never written; the automation's reports
 * land on this record instead.
 *
 * Status:
 *   queued      waiting to be sent
 *   sending     sent; waiting for the automation's answer
 *   awaiting    accepted; waiting for the automation to report a result
 *   processing  the automation is reporting progress
 *   passed      every property went through
 *   partial     some properties went through, some failed
 *   failed      the automation reported a failure
 *   error       no usable answer: unreachable, timed out, or the submission
 *               could not be built
 *   timed_out   accepted, but no final report arrived in time
 *   cancelled   cancelled before it was sent
 */
export const RUN_STATUSES = [
  'queued',
  'sending',
  'awaiting',
  'processing',
  'passed',
  'partial',
  'failed',
  'error',
  'timed_out',
  'cancelled',
];

export const FINAL_RUN_STATUSES = [
  'passed',
  'partial',
  'failed',
  'error',
  'timed_out',
  'cancelled',
];

const EventSchema = new mongoose.Schema(
  {
    at: { type: Date, default: Date.now },
    // system: this app; response: the automation's answer to the request;
    // notify / webhook: a report the automation sent afterwards, and which
    // endpoint it used.
    source: {
      type: String,
      enum: ['system', 'response', 'notify', 'webhook'],
      default: 'system',
    },
    kind: { type: String, default: 'note' },
    status: { type: String, default: '' },
    outcome: { type: String, default: '' },
    stage: { type: String, default: '' },
    message: { type: String, default: '' },
    property_id: { type: String, default: '' },
    claim_id: { type: String, default: '' },
    error_type: { type: String, default: '' },
    error_code: { type: String, default: '' },
    // What the automation sent, as JSON text (size-capped).
    data: { type: String, default: '' },
  },
  { _id: false },
);

const ResultSchema = new mongoose.Schema(
  {
    property_id: { type: String, default: '' },
    outcome: {
      type: String,
      enum: ['passed', 'failed', 'pending'],
      default: 'pending',
    },
    status: { type: String, default: '' },
    claim_id: { type: String, default: '' },
    message: { type: String, default: '' },
    updated_at: { type: Date, default: Date.now },
  },
  { _id: false },
);

const TestSubmissionRunSchema = new mongoose.Schema(
  {
    job_id: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'TestSubmissionJob',
      required: true,
    },
    job_number: { type: String, default: '' },
    // Random, so it can identify the run to the automation and back without
    // being guessable by anyone else posting reports.
    run_id: { type: String, required: true, unique: true },
    sequence: { type: Number, required: true },

    status: { type: String, enum: RUN_STATUSES, default: 'queued' },

    source: {
      case_id: { type: mongoose.Schema.Types.ObjectId, ref: 'UserCases' },
      case_number: { type: String, default: '' },
      user_id: { type: mongoose.Schema.Types.ObjectId, ref: 'UserInformation' },
      claimant_name: { type: String, default: '' },
    },

    property_ids: [{ type: String }],
    documents: [
      {
        key: { type: String },
        type: { type: String },
        filename: { type: String },
        _id: false,
      },
    ],
    // Documents on the claim that could not be offered to the automation, and
    // why: a file missing from storage is worth knowing before blaming the
    // automation for not uploading it.
    missing_documents: [
      { key: { type: String }, type: { type: String }, reason: { type: String }, _id: false },
    ],

    // The request as sent, with the SSN masked and document links stripped of
    // their signatures.
    request: { type: mongoose.Schema.Types.Mixed, default: null },
    response: {
      http_status: { type: Number, default: null },
      // As JSON text, size-capped.
      body: { type: String, default: '' },
      received_at: { type: Date, default: null },
      duration_ms: { type: Number, default: null },
    },

    automation_task_id: { type: String, default: '' },
    poll_url: { type: String, default: '' },

    results: [ResultSchema],

    // Whether the automation said it ran this in simulation mode.
    simulation_confirmed: { type: Boolean, default: null },
    // Set when the automation reported a filed claim — which a simulated run
    // must never produce.
    filing_suspected: { type: Boolean, default: false },

    last_stage: { type: String, default: '' },
    message: { type: String, default: '' },

    events: [EventSchema],

    queued_at: { type: Date, default: Date.now },
    sent_at: { type: Date, default: null },
    answered_at: { type: Date, default: null },
    completed_at: { type: Date, default: null },
    last_activity_at: { type: Date, default: Date.now },
  },
  { timestamps: true, collection: 'testsubmissionruns' },
);

TestSubmissionRunSchema.index({ job_id: 1, sequence: 1 });
TestSubmissionRunSchema.index({ job_id: 1, status: 1 });
TestSubmissionRunSchema.index({ automation_task_id: 1 });

const TestSubmissionRun =
  mongoose.models.TestSubmissionRun ||
  mongoose.model('TestSubmissionRun', TestSubmissionRunSchema);

export default TestSubmissionRun;
