import mongoose from 'mongoose';

/**
 * A browser an admin is signed in on.
 *
 * Signing in gives the browser a random secret in an httpOnly cookie; only its
 * SHA-256 is kept here. The admin console trades that cookie, together with
 * the admin's own access token (expired or not), for a fresh token whenever
 * the old one runs out, so the console keeps working until the admin signs
 * out.
 *
 * A session ends when the admin signs out on that browser, when it goes
 * unused for ADMIN_SESSION_IDLE_DAYS (30 by default), when the account's
 * password is reset, or when the account is no longer an admin. MongoDB
 * removes expired records itself (TTL index on expires_at).
 */
const AdminSessionSchema = new mongoose.Schema(
  {
    // The UserLogin record, the `id` claim of the account's tokens.
    login_id: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'UserLogin',
      required: true,
      index: true,
    },
    token_hash: { type: String, required: true, unique: true },
    created_at: { type: Date, default: Date.now },
    last_used_at: { type: Date, default: Date.now },
    expires_at: { type: Date, required: true },
    user_agent: { type: String, default: '' },
  },
  { collection: 'adminsessions', versionKey: false },
);

AdminSessionSchema.index({ expires_at: 1 }, { expireAfterSeconds: 0 });

const AdminSession =
  mongoose.models.AdminSession || mongoose.model('AdminSession', AdminSessionSchema);

export default AdminSession;
