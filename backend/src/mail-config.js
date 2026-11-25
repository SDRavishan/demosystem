import "dotenv/config";
import { z } from "zod";
const mailbox = z.string().trim().toLowerCase().max(254).email();
function boolean(env, key, fallback) {
  const value = env[key] ?? String(fallback);
  if (!["true", "false"].includes(value))
    throw new Error(`Invalid ${key}: use true or false.`);
  return value === "true";
}
function integer(env, key, fallback, min, max) {
  const value = Number(env[key] ?? fallback);
  if (!Number.isInteger(value) || value < min || value > max)
    throw new Error(`Invalid ${key}.`);
  return value;
}
function settingsFromEnv(env = process.env, { requireSender = false } = {}) {
  const enabled = boolean(env, "MAIL_ENABLED", false);
  const settings = {
    enabled,
    host: String(env.SMTP_HOST ?? "").trim(),
    port: integer(env, "SMTP_PORT", 587, 1, 65535),
    secure: boolean(env, "SMTP_SECURE", false),
    user: String(env.SMTP_USER ?? "").trim(),
    // Do not trim credentials: some providers use meaningful whitespace.
    password: env.SMTP_PASSWORD ?? "",
    fromName: String(env.MAIL_FROM_NAME ?? "Sumithra Garment").trim(),
    fromEmail: String(env.MAIL_FROM_EMAIL ?? "")
      .trim()
      .toLowerCase(),
    intervalMs: integer(env, "MAIL_POLL_SECONDS", 15, 5, 300) * 1000,
    batchSize: integer(env, "MAIL_BATCH_SIZE", 10, 1, 50),
    maxAttempts: integer(env, "MAIL_MAX_ATTEMPTS", 6, 1, 20),
    leaseSeconds: 300,
    digestSeconds: integer(env, "MAIL_DIGEST_SECONDS", 300, 60, 3600),
    prepareLimit: integer(env, "MAIL_PREPARE_LIMIT", 100, 1, 1000),
  };
  if (!enabled && !requireSender) return settings;
  if (
    !settings.host ||
    !/^[A-Za-z0-9.-]+$/.test(settings.host) ||
    settings.host.length > 253
  )
    throw new Error("Configure SMTP_HOST with the provider's SMTP hostname.");
  if (!settings.user || !settings.password || /[\r\n]/.test(settings.user))
    throw new Error("Configure SMTP_USER and SMTP_PASSWORD in backend/.env.");
  if (!mailbox.safeParse(settings.fromEmail).success)
    throw new Error("Configure a valid MAIL_FROM_EMAIL.");
  if (
    !settings.fromName ||
    settings.fromName.length > 120 ||
    /[\r\n]/.test(settings.fromName)
  )
    throw new Error("Invalid MAIL_FROM_NAME.");
  if (settings.port === 465 && !settings.secure)
    throw new Error("SMTP port 465 requires SMTP_SECURE=true.");
  if (settings.port === 587 && settings.secure)
    throw new Error(
      "SMTP port 587 requires SMTP_SECURE=false; STARTTLS is enforced.",
    );
  if (
    settings.host.toLowerCase() === "smtp.gmail.com" &&
    settings.user.toLowerCase() !== settings.fromEmail
  )
    throw new Error(
      "For Gmail, set SMTP_USER and MAIL_FROM_EMAIL to the same sender address.",
    );
  settings.messageDomain = settings.fromEmail.split("@")[1];
  return settings;
}

export function readMailConfig(env = process.env, options = {}) {
  try {
    return settingsFromEnv(env, options);
  } catch (error) {
    error.code = "MAIL_CONFIGURATION_ERROR";
    throw error;
  }
}