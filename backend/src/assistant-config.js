function count(env, name, fallback, max) {
  const value = Number(env[name] ?? fallback);
  if (!Number.isInteger(value) || value < 1 || value > max)
    throw new Error(`Invalid ${name}`);
  return value;
}
export function readAssistantConfig(env = process.env) {
  const enabled = env.ASSISTANT_ENABLED === "true";
  if (
    env.ASSISTANT_ENABLED &&
    !["true", "false"].includes(env.ASSISTANT_ENABLED)
  )
    throw new Error("Invalid ASSISTANT_ENABLED");
  const model = env.GEMINI_MODEL || "gemini-3.5-flash-lite";
  if (!/^gemini-[a-z0-9.-]{1,80}$/.test(model))
    throw new Error("Invalid GEMINI_MODEL");
  return Object.freeze({
    enabled,
    apiKey: env.GEMINI_API_KEY || "",
    model,
    projectPerMinute: count(env, "ASSISTANT_PROJECT_PER_MINUTE", 4, 1000),
    projectPerDay: count(env, "ASSISTANT_PROJECT_PER_DAY", 100, 100000),
    userPerDay: count(env, "ASSISTANT_USER_PER_DAY", 20, 10000),
  });
}