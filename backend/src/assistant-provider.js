import { z } from "zod";
import { ApiError } from "./errors.js";
export const planSchema = z
  .object({
    kind: z.enum(["LIST", "SUMMARY"]),
    status: z.enum(["ALL", "NORMAL", "WARNING", "LOW"]),
  })
  .strict();
const safeVocabulary = new Set(
  "stock stocks inventory material materials item items quantity quantities available availability balance balances level levels minimum min normal warning low below above equal equals summary summarize overview count counts total how many much what which show list details check please me my our at in for of and is are the a an can you could tell give there current currently all every location locations warehouse warehouses storage on status about from with has have need only to selected_location selected_material".split(
    " ",
  ),
);
export function createGeminiPlanner(settings, { client = null } = {}) {
  let cached = client;
  return async function plan(safeQuestion, signal) {
    // Defense in depth: never forward arbitrary text even if a caller bypassed the tokenizer.
    if (
      !safeQuestion ||
      safeQuestion.split(" ").some((word) => !safeVocabulary.has(word))
    )
      throw new ApiError(
        400,
        "ASSISTANT_QUESTION_UNCLEAR",
        "Use a simple stock question.",
      );
    try {
      if (!cached) {
        const { GoogleGenAI } = await import("@google/genai");
        cached = new GoogleGenAI({
          apiKey: settings.apiKey,
          httpOptions: { timeout: 15000, retryOptions: { attempts: 1 } },
        });
      }
      const response = await cached.models.generateContent({
        model: settings.model,
        contents: `Classify these stock-question keywords: ${safeQuestion}`,
        config: {
          abortSignal: signal,
          automaticContinuation: false,
          candidateCount: 1,
          temperature: 0,
          maxOutputTokens: 512,
          systemInstruction:
            "Classify a current-stock question. Call read_stock exactly once. LIST means stock/material quantities, minimum levels or status rows. SUMMARY means counts/totals by location or status. Use ALL status unless a specific stock status is requested. selected_material and selected_location are opaque placeholders already resolved by the server. Do not invent data or produce a text answer.",
          tools: [
            {
              functionDeclarations: [
                {
                  name: "read_stock",
                  description:
                    "Read current stock rows or stock-record counts. The server owns material/location authorization.",
                  parametersJsonSchema: {
                    type: "object",
                    properties: {
                      kind: { type: "string", enum: ["LIST", "SUMMARY"] },
                      status: {
                        type: "string",
                        enum: ["ALL", "NORMAL", "WARNING", "LOW"],
                      },
                    },
                    required: ["kind", "status"],
                    additionalProperties: false,
                  },
                },
              ],
            },
          ],
          toolConfig: {
            functionCallingConfig: {
              mode: "ANY",
              allowedFunctionNames: ["read_stock"],
            },
          },
        },
      });
      const calls = response.functionCalls;
      if (
        !Array.isArray(calls) ||
        calls.length !== 1 ||
        calls[0].name !== "read_stock"
      )
        throw new ApiError(
          502,
          "ASSISTANT_PLAN_INVALID",
          "The stock question could not be understood. Try a shorter question.",
        );
      const parsed = planSchema.safeParse(calls[0].args);
      if (!parsed.success)
        throw new ApiError(
          502,
          "ASSISTANT_PLAN_INVALID",
          "The stock question could not be understood. Try a shorter question.",
        );
      return parsed.data;
    } catch (error) {
      if (error instanceof ApiError || error.name === "AbortError") throw error;
      // Never expose/log the provider's message, request payload or credentials.
      const status = Number(error.status ?? error.code);
      throw new ApiError(
        status === 429 ? 429 : 503,
        status === 429 ? "ASSISTANT_PROVIDER_LIMIT" : "ASSISTANT_UNAVAILABLE",
        status === 429
          ? "The assistant quota is temporarily unavailable. Please try again later."
          : "The assistant is temporarily unavailable. Please try again later.",
      );
    }
  };
}