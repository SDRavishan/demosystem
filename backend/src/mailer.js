import nodemailer from "nodemailer";
export function createMailer(
  settings,
  createTransport = nodemailer.createTransport,
) {
  return createTransport({
    host: settings.host,
    port: settings.port,
    secure: settings.secure,
    auth: { user: settings.user, pass: settings.password },
    requireTLS: !settings.secure,
    tls: { rejectUnauthorized: true, minVersion: "TLSv1.2" },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 20000,
    pool: false,
    logger: false,
    debug: false,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
}
export function safeMailError(error) {
  const known = new Set([
    "MAIL_CONFIGURATION_ERROR",
    "ER_NO_SUCH_TABLE",
    "ER_BAD_FIELD_ERROR",
    "ER_ACCESS_DENIED_ERROR",
    "ER_DBACCESS_DENIED_ERROR",
    "ER_BAD_DB_ERROR",
    "ER_LOCK_DEADLOCK",
    "ER_LOCK_WAIT_TIMEOUT",
    "ENOTFOUND",
    "EAUTH",
    "ECONNECTION",
    "ECONNREFUSED",
    "ECONNRESET",
    "ETIMEDOUT",
    "EDNS",
    "ESOCKET",
    "ETLS",
    "EENVELOPE",
    "EMESSAGE",
    "ERECIPIENT",
    "SMTP_NOT_ACCEPTED",
    "INVALID_EMAIL_EVENT",
    "LEASE_LOST",
    "ATTEMPTS_EXHAUSTED",
    "NO_RECIPIENTS",
  ]);
  if (known.has(error?.code)) return error.code;
  if (
    Number.isInteger(error?.responseCode) &&
    error.responseCode >= 400 &&
    error.responseCode <= 599
  )
    return `SMTP_${error.responseCode}`;
  return "EMAIL_DELIVERY_ERROR";
}
export const retrySeconds = (attempts) =>
  Math.min(3600, 30 * 2 ** Math.min(Math.max(0, attempts - 1), 7));
export function permanentRecipientFailure(error) {
  return (
    /^RCPT(?:\s|$)/i.test(String(error?.command ?? "")) &&
    error.responseCode >= 500 &&
    error.responseCode <= 599 &&
    error.responseCode !== 503
  );
}