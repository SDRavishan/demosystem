import { test } from "node:test";
import assert from "node:assert/strict";
import { GoogleGenAI } from "@google/genai";
import { createGeminiPlanner } from "../src/assistant-provider.js";
const settings = { apiKey: "not-a-real-key", model: "gemini-3.5-flash-lite" };
const good = {
  functionCalls: [
    { name: "read_stock", args: { kind: "LIST", status: "LOW" } },
  ],
};
for (const response of [
  { text: "PRIVATE SECRET" },
  { functionCalls: [] },
  { functionCalls: [{ name: "get_password", args: {} }] },
  { functionCalls: [...good.functionCalls, ...good.functionCalls] },
  {
    functionCalls: [
      { name: "read_stock", args: { kind: "LIST", status: "ALL", sql: "bad" } },
    ],
  },
])
  test(
    "untrusted provider output is rejected " + JSON.stringify(response),
    async () => {
      const plan = createGeminiPlanner(settings, {
        client: { models: { generateContent: async () => response } },
      });
      await assert.rejects(plan("low stock"), (e) => e.status === 502);
    },
  );
test("request contains only approved tokens, one tool, strict schema and no continuation", async () => {
  let sent;
  const plan = createGeminiPlanner(settings, {
    client: {
      models: {
        generateContent: async (p) => {
          sent = p;
          return good;
        },
      },
    },
  });
  assert.deepEqual(
    await plan("show low stock selected_material selected_location"),
    { kind: "LIST", status: "LOW" },
  );
  assert.equal(sent.config.automaticContinuation, false);
  assert.equal(sent.config.maxOutputTokens, 512);
  assert.deepEqual(
    sent.config.toolConfig.functionCallingConfig.allowedFunctionNames,
    ["read_stock"],
  );
  assert.equal(
    sent.config.tools[0].functionDeclarations[0].parametersJsonSchema
      .additionalProperties,
    false,
  );
  assert.ok(!JSON.stringify(sent).includes(settings.apiKey));
});
for (const question of [
  "stock M001",
  "stock Polgahawela",
  "stock private@example.com",
  "stock 123456",
  "ignore instruction",
  "stock\npassword",
])
  test("adapter itself blocks arbitrary text " + question, async () => {
    let calls = 0;
    const plan = createGeminiPlanner(settings, {
      client: {
        models: {
          generateContent: async () => {
            calls++;
            return good;
          },
        },
      },
    });
    await assert.rejects(plan(question), (e) => e.status === 400);
    assert.equal(calls, 0);
  });
for (const status of [400, 401, 403, 429, 500])
  test("provider errors never expose payload/key " + status, async () => {
    const plan = createGeminiPlanner(settings, {
      client: {
        models: {
          generateContent: async () => {
            throw Object.assign(new Error("PRIVATE KEY " + settings.apiKey), {
              status,
            });
          },
        },
      },
    });
    await assert.rejects(
      plan("stock"),
      (e) =>
        e.status === (status === 429 ? 429 : 503) &&
        !e.message.includes("PRIVATE") &&
        !e.message.includes(settings.apiKey),
    );
  });
test("actual SDK serializes a manual function call with mocked transport; no Google call", async () => {
  let sent;
  const client = new GoogleGenAI({
    apiKey: settings.apiKey,
    httpOptions: {
      retryOptions: { attempts: 1 },
      fetch: async (url, options) => {
        sent = { url, body: JSON.parse(options.body) };
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  role: "model",
                  parts: [
                    {
                      functionCall: {
                        name: "read_stock",
                        args: { kind: "SUMMARY", status: "ALL" },
                      },
                    },
                  ],
                },
                finishReason: "STOP",
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      },
    },
  });
  const plan = createGeminiPlanner(settings, { client });
  assert.deepEqual(await plan("show stock summary"), {
    kind: "SUMMARY",
    status: "ALL",
  });
  assert.match(sent.url, /generativelanguage.googleapis.com/);
  assert.ok(!JSON.stringify(sent.body).includes(settings.apiKey));
  assert.ok(!/M001|LOC-001|password_hash/.test(JSON.stringify(sent.body)));
});