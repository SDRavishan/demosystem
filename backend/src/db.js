import mysql from "mysql2/promise";
import { config } from "./config.js";

export const pool = mysql.createPool(config.db);

// The callback must contain DB work only: no email, HTTP calls or other side effects.
export async function inTransaction(db, operation) {
  for (let attempt = 0; ; attempt += 1) {
    const connection = await db.getConnection();
    let committing = false;
    try {
      await connection.beginTransaction();
      const result = await operation(connection);
      committing = true;
      await connection.commit();
      return result;
    } catch (error) {
      try {
        await connection.rollback();
      } catch {
        connection.destroy();
      }
      // A lost COMMIT response has an uncertain outcome: never blindly replay it.
      if (
        !committing &&
        attempt < 2 &&
        ["ER_LOCK_DEADLOCK", "ER_LOCK_WAIT_TIMEOUT"].includes(error.code)
      ) {
        await new Promise((resolve) => setTimeout(resolve, 40 * (attempt + 1)));
      } else {
        throw error;
      }
    } finally {
      connection.release();
    }
  }
}
