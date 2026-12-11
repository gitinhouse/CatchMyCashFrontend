import mongoose from "mongoose";

const UserCasesSchema = new mongoose.Schema(
  {
    user_id: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "UserInformation",
      required: true,
    },

    case_id: { type: String, required: true },
    status: { type: Boolean, default: true },

    automation_id: { type: String },
    claim_id: { type: String },

    claim_status: {
      type: String,
      enum: ["Success", "Pending", "Failed"],
    },

    claim_message: { type: String, default: "" },

    // Admin-managed workflow status. Separate from `claim_status` (reported by
    // the automation) and `status` (the legacy approval flag). The full trail
    // of changes lives in CaseStatusHistory; these fields are the current
    // value, denormalised so lists and the tracking page can read it directly.
    case_status: { type: String, default: null, index: true },
    case_status_note: { type: String, default: "" },
    case_status_updated_at: { type: Date, default: null },
    case_status_updated_by: { type: String, default: "" },

    // The DocuSign envelope for the agreement signing, kept so the admin can
    // follow it. For claims of $1,000+ it carries a remote notary, and the
    // claimant signs in a live OneNotary session instead of on our site.
    agreement_envelope: {
      envelope_id: { type: String, default: null, index: true },
      notary_required: { type: Boolean, default: false },
      claim_amount: { type: Number, default: null },
      status: { type: String, default: null },
      sent_at: { type: Date, default: null },
      status_checked_at: { type: Date, default: null },
      completed_at: { type: Date, default: null },
      voided_at: { type: Date, default: null },
      voided_reason: { type: String, default: "" },
      linked_by: { type: String, default: "" },
    },

    claim_process_task_id: { type: String, index: true },
    claim_process_task_status: { type: String },
    claim_process_message: { type: String, default: "" },

    document_upload_task_id: { type: String, index: true },
    document_upload_task_status: { type: String },
    document_upload_message: { type: String, default: "" },

    claim_process_stage: { type: Number },

    property_ids: [{ type: String }],
    poll_url: { type: String },
    submitted_at: { type: Date },
    createdAt: { type: Date, default: Date.now },

    // Claim retry fields
    claim_retry_count: {
      type: Number,
      default: 0,
    },

    claim_max_retries: {
      type: Number,
      default: 3,
    },

    claim_retryable: {
      type: Boolean,
      default: false,
    },

    claim_retry_exhausted: {
      type: Boolean,
      default: false,
    },

    claim_next_retry_at: {
      type: Date,
      default: null,
    },

    claim_last_attempt_at: {
      type: Date,
      default: null,
    },

    claim_error_type: {
      type: String,
      enum: [
        "technical_failure",
        "missing_value",
        "already_claimed",
        "property_not_found",
        "invalid_request",
        "submission_uncertain",
      ],
      default: null,
    },

    claim_error_code: {
      type: String,
      default: null,
    },

    claim_failed_stage: {
      type: String,
      default: null,
    },

    // Document upload retry fields
    document_upload_retry_count: {
      type: Number,
      default: 0,
    },

    document_upload_max_retries: {
      type: Number,
      default: 3,
    },

    document_upload_retryable: {
      type: Boolean,
      default: false,
    },

    document_upload_retry_exhausted: {
      type: Boolean,
      default: false,
    },

    document_upload_next_retry_at: {
      type: Date,
      default: null,
    },

    document_upload_last_attempt_at: {
      type: Date,
      default: null,
    },

    document_upload_error_type: {
      type: String,
      default: null,
    },

    document_upload_error_code: {
      type: String,
      default: null,
    },

    document_upload_failed_stage: {
      type: String,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

// Prevent OverwriteModelError in Next.js hot reload
const UserCases =
  mongoose.models.UserCases ||
  mongoose.model("UserCases", UserCasesSchema);

export default UserCases;