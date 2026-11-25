import { test } from "node:test";
import assert from "node:assert/strict";
import nodemailer from "nodemailer";
import { readMailConfig } from "../src/mail-config.js";
import {
  createMailer,
  safeMailError,
  retrySeconds,
  permanentRecipientFailure,
} from "../src/mailer.js";
import { parseLowStockEvent, lowStockMessage } from "../src/mail-content.js";
const env = {
  MAIL_ENABLED: "true",
  SMTP_HOST: "smtp.gmail.com",
  SMTP_PORT: "465",
  SMTP_SECURE: "true",
  SMTP_USER: "sender@example.test",
  SMTP_PASSWORD: "private test credential",
  MAIL_FROM_EMAIL: "sender@example.test",
};
const settings = readMailConfig(env);
const context = {
  transaction_id: 1,
  location_code: "LOC-001",
  location_name: "Warehouse <North>",
  location_active: 1,
  material_code: "M001",
  material_name: "Cotton <script>alert(1)</script>",
  transaction_unit: "m",
  current_unit: "m",
  event_quantity: "10.125",
  current_quantity: "9.125",
  minimum_stock: "50.000",
  event_at: "2026-11-24T12:00:00.000Z",
  superseded: 0,
};
const payload = {
  event: "LOW_STOCK",
  locationCode: "LOC-001",
  materialCode: "M001",
  materialName: "Cotton",
  quantity: 10.125,
  minimumStock: 50,
  unit: "m",
  transactionId: "TXN-000001",
};
test("mail is disabled with no sender by default", () =>
  assert.equal(readMailConfig({}).enabled, false));
test("Gmail implicit TLS configuration is valid", () => {
  assert.equal(settings.port, 465);
  assert.equal(settings.secure, true);
  assert.equal(settings.messageDomain, "example.test");
});
test("STARTTLS 587 is supported with secure=false", () =>
  assert.equal(
    readMailConfig({ ...env, SMTP_PORT: "587", SMTP_SECURE: "false" }).secure,
    false,
  ));
for (const [field, value] of [
  ["MAIL_ENABLED", "yes"],
  ["SMTP_PORT", "bad"],
  ["SMTP_PORT", "0"],
  ["SMTP_HOST", ""],
  ["SMTP_HOST", "smtp://password@host"],
  ["SMTP_USER", ""],
  ["SMTP_PASSWORD", ""],
  ["MAIL_FROM_EMAIL", "bad\r\nBcc:x@example.test"],
  ["MAIL_FROM_NAME", "Bad\nName"],
  ["MAIL_POLL_SECONDS", "1"],
  ["MAIL_BATCH_SIZE", "0"],
  ["MAIL_MAX_ATTEMPTS", "0"],
  ["SMTP_SECURE", "bad"],
])
  test("invalid configuration rejects " + field + " " + value, () =>
    assert.throws(() => readMailConfig({ ...env, [field]: value }), {
      code: "MAIL_CONFIGURATION_ERROR",
    }),
  );
test("465 must be secure and 587 must upgrade using STARTTLS", () => {
  assert.throws(() => readMailConfig({ ...env, SMTP_SECURE: "false" }));
  assert.throws(() => readMailConfig({ ...env, SMTP_PORT: "587" }));
});
test("verify requires sender details even with sending disabled", () =>
  assert.throws(() =>
    readMailConfig({ MAIL_ENABLED: "false" }, { requireSender: true }),
  ));
test("SMTP authentication and message sender are configured without logging credentials", () => {
  let options;
  createMailer(settings, (value) => (options = value));
  assert.equal(options.auth.pass, env.SMTP_PASSWORD);
  assert.equal(options.requireTLS, false);
  assert.equal(options.tls.rejectUnauthorized, true);
  assert.equal(options.tls.minVersion, "TLSv1.2");
  assert.equal(options.logger, false);
  assert.equal(options.debug, false);
  assert.equal(options.disableFileAccess, true);
  assert.equal(options.disableUrlAccess, true);
});
test("STARTTLS cannot silently fall back to plaintext", () => {
  const options = createMailer(
    { ...settings, secure: false },
    (value) => value,
  );
  assert.equal(options.requireTLS, true);
});
test("valid durable payload must match its history source", () =>
  assert.deepEqual(
    parseLowStockEvent(JSON.stringify(payload), context),
    payload,
  ));
for (const change of [
  { event: "OTHER" },
  { locationCode: "LOC-002" },
  { materialCode: "M002" },
  { quantity: 1 },
  { minimumStock: 10 },
  { quantity: 0.0001 },
  { unit: "kg" },
  { transactionId: "TXN-000002" },
  { extra: true },
])
  test("bad event is rejected " + JSON.stringify(change), () =>
    assert.throws(
      () => parseLowStockEvent({ ...payload, ...change }, context),
      { code: "INVALID_EMAIL_EVENT" },
    ),
  );
test("corrupt event JSON is not mailed", () =>
  assert.throws(() => parseLowStockEvent("bad JSON", context), {
    code: "INVALID_EMAIL_EVENT",
  }));
const message = (recipient = "one@example.test") =>
  lowStockMessage({ id: 1, payload, context, recipient, settings });
test("each mail has only one recipient and an explicit SMTP envelope", () => {
  const m = message();
  assert.deepEqual(m.envelope.to, ["one@example.test"]);
  assert.equal(m.to.address, "one@example.test");
  assert.equal(m.cc, undefined);
  assert.equal(m.bcc, undefined);
  assert.equal(m.envelope.from, settings.fromEmail);
});
test("message IDs are stable per event and recipient, distinct across recipients", () => {
  assert.equal(message().messageId, message().messageId);
  assert.notEqual(message().messageId, message("two@example.test").messageId);
});
test("HTML is escaped and text contains latest and event quantities", () => {
  const m = message();
  assert.doesNotMatch(m.html, /<script>/);
  assert.match(m.html, /&lt;script&gt;/);
  assert.match(m.html, /Warehouse &lt;North&gt;/);
  assert.match(m.text, /10\.125 m/);
  assert.match(m.text, /9\.125 m/);
  assert.match(m.text, /50 m/);
  assert.match(m.text, /17:30/);
  assert.equal(m.disableFileAccess, true);
  assert.equal(m.disableUrlAccess, true);
});
test("Nodemailer generates real multipart MIME without sending anything", async () => {
  const transport = nodemailer.createTransport({
    streamTransport: true,
    buffer: true,
    newline: "unix",
  });
  const result = await transport.sendMail(message());
  const mime = result.message.toString();
  assert.match(mime, /multipart\/alternative/);
  assert.match(mime, /Content-Type: text\/plain/);
  assert.match(mime, /Content-Type: text\/html/);
  assert.match(mime, /To: one@example.test/);
  assert.doesNotMatch(mime, /private test credential/);
});
test("SMTP errors expose only safe codes, never private response/message", () => {
  assert.equal(
    safeMailError({
      code: "EAUTH",
      message: env.SMTP_PASSWORD,
      response: "secret",
    }),
    "EAUTH",
  );
  assert.equal(
    safeMailError({ code: "secret", message: "sql password" }),
    "EMAIL_DELIVERY_ERROR",
  );
  assert.equal(safeMailError({ responseCode: 550 }), "SMTP_550");
});
test("only permanent RCPT rejection is considered a permanent recipient failure", () => {
  assert.equal(
    permanentRecipientFailure({ command: "RCPT TO", responseCode: 550 }),
    true,
  );
  for (const value of [
    { command: "RCPT TO", responseCode: 450 },
    { command: "RCPT TO", responseCode: 503 },
    { command: "AUTH PLAIN", responseCode: 535 },
    {},
  ])
    assert.equal(permanentRecipientFailure(value), false);
});
test("retry delay increases and is bounded", () => {
  assert.equal(retrySeconds(1), 30);
  assert.equal(retrySeconds(2), 60);
  assert.equal(retrySeconds(6), 960);
  assert.equal(retrySeconds(100), 3600);
});

test("Gmail uses one consistent authenticated sender address", () => {
  assert.throws(
    () => readMailConfig({ ...env, MAIL_FROM_EMAIL: "different@example.test" }),
    { code: "MAIL_CONFIGURATION_ERROR" },
  );
});