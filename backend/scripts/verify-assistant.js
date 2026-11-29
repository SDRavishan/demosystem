import "dotenv/config";
import { readAssistantConfig } from "../src/assistant-config.js";
import { createGeminiPlanner } from "../src/assistant-provider.js";
try {
  const settings = readAssistantConfig();
  if (!settings.enabled || !settings.apiKey) throw new Error("NOT_CONFIGURED");
  // One optional live provider call; no DB connection, names or stock values.
  const plan = await createGeminiPlanner(settings)(
    "show stock summary",
    AbortSignal.timeout(20000),
  );
  console.log(
    `Assistant provider connected. Safe plan: ${plan.kind}/${plan.status}. No stock data was sent.`,
  );
} catch (error) {
  const code = [
    "ASSISTANT_PROVIDER_LIMIT",
    "ASSISTANT_UNAVAILABLE",
    "ASSISTANT_PLAN_INVALID",
  ].includes(error.code)
    ? error.code
    : "NOT_CONFIGURED_OR_UNAVAILABLE";
  console.error(
    `Assistant check failed: ${code}. Check the private API key, selected model and project quota in AI Studio.`,
  );
  process.exitCode = 1;
}