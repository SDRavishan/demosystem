import { ApiError } from "./errors.js";

export const CATALOG_WRITERS = ["ADMIN", "STORE_MANAGER"];

export async function lockCatalogWriter(connection, actorId) {
  // Same lock order as account and location changes. Recheck current permissions.
  await connection.execute(`
    SELECT id FROM users WHERE role = 'ADMIN' AND is_active = 1 ORDER BY id FOR UPDATE`);
  const [rows] = await connection.execute(
    "SELECT id, role, is_active, assigned_location FROM users WHERE id = ? FOR UPDATE",
    [actorId],
  );
  const actor = rows[0];
  if (!actor?.is_active || !CATALOG_WRITERS.includes(actor.role)) {
    throw new ApiError(
      403,
      "FORBIDDEN",
      "You do not have permission to manage the catalog.",
    );
  }
  if (actor.role === "STORE_MANAGER") {
    const [locations] = await connection.execute(
      "SELECT is_active FROM locations WHERE code = ? FOR SHARE",
      [actor.assigned_location],
    );
    if (!locations[0]?.is_active)
      throw new ApiError(
        403,
        "FORBIDDEN",
        "An active assigned storage location is required.",
      );
  }
}
