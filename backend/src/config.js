import "dotenv/config";
import { readFileSync } from "node:fs";

for (const key of [
  "CLIENT_ORIGIN",
  "DB_HOST",
  "DB_NAME",
  "DB_USER",
  "DB_PASSWORD",
]) {
  if (!process.env[key])
    throw new Error(`Missing environment variable: ${key}`);
}

function integer(name, fallback, min, max) {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`Invalid ${name}`);
  }
  return value;
}

const origin = new URL(process.env.CLIENT_ORIGIN);
if (origin.origin !== process.env.CLIENT_ORIGIN) {
  throw new Error(
    "CLIENT_ORIGIN must be an origin without a trailing slash or path.",
  );
}
const production = process.env.NODE_ENV === "production";
if (production && origin.protocol !== "https:") {
  throw new Error("Production CLIENT_ORIGIN must use HTTPS.");
}
if (!["http:", "https:"].includes(origin.protocol))
  throw new Error("Invalid CLIENT_ORIGIN");
if (process.env.DB_SSL && !["true", "false"].includes(process.env.DB_SSL)) {
  throw new Error("DB_SSL must be true or false.");
}

export const config = {
  production,
  origin: origin.origin,
  port: integer("PORT", 5000, 1, 65535),
  trustProxyHops: integer("TRUST_PROXY_HOPS", 0, 0, 10),
  cookieName: production ? "__Host-sumithra_sid" : "sumithra_sid",
  db: {
    host: process.env.DB_HOST,
    port: integer("DB_PORT", 3306, 1, 65535),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    timezone: "Z",
    charset: "utf8mb4",
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 50,
    connectTimeout: 10000,
    multipleStatements: false,
    ...(process.env.DB_SSL === "true"
      ? {
          ssl: {
            rejectUnauthorized: true,
            ...(process.env.DB_SSL_CA_FILE
              ? {
                  ca: readFileSync(process.env.DB_SSL_CA_FILE, "utf8"),
                }
              : {}),
          },
        }
      : {}),
  },
};
