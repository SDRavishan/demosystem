import { readMailConfig } from "../src/mail-config.js";
import { createMailer, safeMailError } from "../src/mailer.js";
let mailer;
try {
  const settings = readMailConfig(process.env, { requireSender: true });
  mailer = createMailer(settings);
  await mailer.verify();
  console.log(
    "SMTP connection and authentication verified. No email was sent. Sender-address acceptance and inbox delivery still need a real controlled test.",
  );
} catch (error) {
  if (error.code === "MAIL_CONFIGURATION_ERROR") console.error(error.message);
  console.error(
    `SMTP verification failed: ${safeMailError(error)}. Check SMTP settings, credentials and connectivity. Do not share your password.`,
  );
  process.exitCode = 1;
} finally {
  mailer?.close();
}