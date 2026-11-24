import { ApiError } from "./errors.js";
import { emailSchema } from "./security.js";

// Prepared for the stock outbox/worker. This helper does not send any email.
// Policy: active Admins globally + active Store/Production Managers at the location.
export async function getLowStockRecipients(db, locationCode) {
  const code =
    typeof locationCode === "string" ? locationCode.trim().toUpperCase() : "";
  if (!/^[A-Z0-9][A-Z0-9_-]{0,19}$/.test(code))
    throw new ApiError(
      400,
      "INVALID_LOCATION",
      "Invalid storage location code.",
    );
  const [users] = await db.execute(
    `SELECT id, email, role, assigned_location, is_active FROM users
     WHERE is_active = 1 AND email IS NOT NULL
       AND (role = 'ADMIN' OR (role IN ('STORE_MANAGER','PRODUCTION_MANAGER') AND assigned_location = ?))
     ORDER BY id`,
    [code],
  );
  const emails = new Set();
  for (const user of users) {
    if (
      !user.is_active ||
      !(
        user.role === "ADMIN" ||
        (["STORE_MANAGER", "PRODUCTION_MANAGER"].includes(user.role) &&
          user.assigned_location?.toUpperCase() === code)
      )
    )
      continue;
    const parsed = emailSchema.safeParse(user.email);
    if (parsed.success) emails.add(parsed.data);
  }
  return [...emails];
}
