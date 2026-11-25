import { pool } from "../src/db.js";
import { retryFailedDigest } from "../src/mail-digest-repository.js";
import { safeMailError } from "../src/mailer.js";
try {
  if (process.argv.length !== 3) throw new Error("Pass one numeric digest ID.");
  await retryFailedDigest(pool, process.argv[2]);
  console.log(
    "FAILED digest requeued. Accepted/skipped material records were preserved; current stock and recipient scope will be rechecked.",
  );
} catch (error) {
  console.error(
    `Digest retry not completed: ${safeMailError(error)}. Pass one FAILED numeric digest ID and check migration 012/DB connectivity.`,
  );
  process.exitCode = 1;
} finally {
  await pool.end();
}