import jwt from "jsonwebtoken";

/**
 * Read the bearer token on a request.
 *
 * Errors keep their long-standing messages; `code` says which case it was
 * (token_missing, token_expired or token_invalid) so a client can tell a
 * session that simply ran out from one that was never valid here.
 */
export function verifyToken(req) {
  const authHeader = req.headers.get("authorization");

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    const error = new Error("Unauthorized");
    error.code = "token_missing";
    throw error;
  }

  const token = authHeader.split(" ")[1];
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    return decoded;
  } catch (err) {
    const error = new Error("Invalid or expired token");
    error.code = err?.name === "TokenExpiredError" ? "token_expired" : "token_invalid";
    throw error;
  }
}
