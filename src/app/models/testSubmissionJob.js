import mongoose from 'mongoose';

/**
 * One batch started from Admin → Test Submissions: real John Doe claims
 * replayed through the claim automation in simulation mode, so the whole
 * submission can be exercised without filing anything with the state.
 *
 * Each submission in the batch is a TestSubmissionRun. The job holds the
 * settings it was started with and a running tally of its runs.
 *
 * Status:
 *   queued     created, nothing sent yet
 *   running    submissions are being sent
 *   paused     sending stopped for a safety check (see pause_reason)
 *   waiting    everything is sent; some runs still await the automation's report
 *   completed  every run has a final result
 *   cancelled  stopped by an admin; runs already sent still record their results
 */
export const JOB_STATUSES = [
  'queued',
  'running',
  'paused',
  'waiting',
  'completed',
  'cancelled',
];

// Before the first answer: whether the automation has said it is in
// simulation mode. A job that asks for it holds every other submission until
// the first one is answered, and pauses if the answer does not confirm it.
export const SIMULATION_ACK_STATES = [
  'pending',
  'confirmed',
  'missing',
  'overridden',
  'not_required',
];

const CountsSchema = new mongoose.Schema(
  {
    total: { type: Number, default: 0 },
    queued: { type: Number, default: 0 },
    sending: { type: Number, default: 0 },
    awaiting: { type: Number, default: 0 },
    processing: { type: Number, default: 0 },
    passed: { type: Number, default: 0 },
    partial: { type: Number, default: 0 },
    failed: { type: Number, default: 0 },
    error: { type: Number, default: 0 },
    timed_out: { type: Number, default: 0 },
    cancelled: { type: Number, default: 0 },
  },
  { _id: false },
);

const TestSubmissionJobSchema = new mongoose.Schema(
  {
    // Short and readable, for the admin page and the automation's logs.
    job_number: { type: String, required: true, unique: true },
    mode: { type: String, enum: ['single', 'bulk'], required: true },
    status: {
      type: String,
      enum: JOB_STATUSES,
      default: 'queued',
      index: true,
    },
    requested_count: { type: Number, required: true },

    // The John Doe claims the runs are drawn from, in rotation.
    source_case_ids: [{ type: mongoose.Schema.Types.ObjectId, ref: 'UserCases' }],

    options: {
      concurrency: { type: Number, default: 1 },
      delay_seconds: { type: Number, default: 0 },
      include_documents: { type: Boolean, default: true },
      require_simulation_ack: { type: Boolean, default: true },
      result_timeout_minutes: { type: Number, default: 30 },
    },

    simulation_ack: {
      type: String,
      enum: SIMULATION_ACK_STATES,
      default: 'pending',
    },
    pause_reason: { type: String, default: '' },

    // Where the runs went and where the automation reports back, as they were
    // when the job started.
    automation_host: { type: String, default: '' },
    notify_url: { type: String, default: '' },

    notes: { type: String, default: '' },

    started_by: {
      admin_id: { type: String, default: null },
      admin_email: { type: String, default: '' },
    },

    counts: { type: CountsSchema, default: () => ({}) },

    started_at: { type: Date, default: null },
    finished_at: { type: Date, default: null },
    // Touched by whichever server process is sending this job's runs, so
    // another can tell a job that is being worked on from one left behind by a
    // restart.
    heartbeat_at: { type: Date, default: null },
    cancelled_at: { type: Date, default: null },
    cancelled_by: { type: String, default: '' },
    // Who carried on past a safety pause, and when. pause_reason is kept, so
    // the page can still say what was overridden.
    resumed_at: { type: Date, default: null },
    resumed_by: { type: String, default: '' },
  },
  { timestamps: true, collection: 'testsubmissionjobs' },
);

TestSubmissionJobSchema.index({ createdAt: -1 });

const TestSubmissionJob =
  mongoose.models.TestSubmissionJob ||
  mongoose.model('TestSubmissionJob', TestSubmissionJobSchema);

export default TestSubmissionJob;
