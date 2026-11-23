import { pool, inTransaction } from "../src/db.js";
import { passwordSchema, usernameSchema } from "../src/security.js";
import bcrypt from "bcryptjs";

try {
  const username = usernameSchema.parse(
    process.env.INITIAL_ADMIN_USERNAME || "admin",
  );
  const password = passwordSchema.parse(process.env.INITIAL_ADMIN_PASSWORD);
  const location = process.env.INITIAL_ADMIN_LOCATION || "LOC-003";
  const fullName = (
    process.env.INITIAL_ADMIN_NAME || "System Administrator"
  ).trim();
  const phone = process.env.INITIAL_ADMIN_PHONE || "0711111111";
  if (!fullName || fullName.length > 120 || !/^0\d{9}$/.test(phone))
    throw new Error("Invalid seed name or phone.");
  const passwordHash = await bcrypt.hash(password, 12);
  await inTransaction(pool, async (connection) => {
    const [existing] = await connection.execute(
      "SELECT id FROM users WHERE role = 'ADMIN' AND is_active = 1 LIMIT 1",
    );
    if (existing.length)
      throw new Error(
        "An active administrator already exists. Seed stopped; no password changed.",
      );
    // Initial demo locations only. Existing location names/statuses are preserved.
    for (const [code, name] of [
      ["LOC-001", "Polgahawela"],
      ["LOC-002", "Weeraketiya"],
      ["LOC-003", "Wattala"],
      ["LOC-004", "Hasalaka"],
    ]) {
      await connection.execute(
        "INSERT IGNORE INTO locations (code, name) VALUES (?, ?)",
        [code, name],
      );
    }
    const [places] = await connection.execute(
      "SELECT code FROM locations WHERE code = ? AND is_active = 1",
      [location],
    );
    if (!places.length)
      throw new Error("Seed location must exist and be active.");
    await connection.execute(
      `INSERT INTO users
      (id, full_name, contact_number, username, password_hash, role, assigned_location)
      VALUES (?, ?, ?, ?, ?, 'ADMIN', ?)`,
      ["U003", fullName, phone, username, passwordHash, location],
    );
  });
  console.log(
    "Initial administrator created. Remove INITIAL_ADMIN_PASSWORD from .env now.",
  );
} catch (error) {
  // Never log validation input or database statement values.
  console.error(
    error.name === "ZodError"
      ? "Invalid initial admin username/password. Use >=15 characters and <=72 UTF-8 bytes."
      : error.code
        ? `Seed failed: ${error.code}`
        : error.message,
  );
  process.exitCode = 1;
} finally {
  await pool.end();
}
