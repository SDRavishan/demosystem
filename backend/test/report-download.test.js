import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const source = (
  await readFile(new URL("../../src/services/api.js", import.meta.url), "utf8")
).replaceAll("import.meta.env.VITE_API_BASE_URL", '"/api"');
const originalFetch = globalThis.fetch,
  originalWindow = globalThis.window;
afterEach(() => {
  globalThis.fetch = originalFetch;
  if (originalWindow === undefined) delete globalThis.window;
  else globalThis.window = originalWindow;
});
async function client() {
  const events = [];
  globalThis.window = { dispatchEvent: (e) => events.push(e.type) };
  const module = await import(
    `data:text/javascript;base64,${Buffer.from(source + `\n// instance ${Math.random()}`).toString("base64")}`
  );
  return { ...module, events };
}
const pdf = () =>
  new Response("%PDF-1.7 sample", {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition":
        'attachment; filename="sumithra-stock-20261125.pdf"',
    },
  });
test("PDF download includes session credentials, correct blob and filename", async () => {
  const c = await client();
  let call;
  globalThis.fetch = async (...args) => {
    call = args;
    return pdf();
  };
  const result = await c.apiFile("/reports/example/pdf");
  assert.equal(result.filename, "sumithra-stock-20261125.pdf");
  assert.equal(await result.blob.text(), "%PDF-1.7 sample");
  assert.equal(call[0], "/api/reports/example/pdf");
  assert.equal(call[1].credentials, "include");
  assert.equal(call[1].method, "GET");
});
test("fallback filename with absent or unsafe header", async () => {
  const c = await client();
  globalThis.fetch = async () =>
    new Response("%PDF-1", {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": 'attachment; filename="../../evil.pdf"',
      },
    });
  assert.equal((await c.apiFile("/file")).filename, "sumithra-report.pdf");
});
test("JSON API error surfaces export status and code", async () => {
  const c = await client();
  globalThis.fetch = async () =>
    Response.json(
      { message: "Snapshot expired", code: "REPORT_EXPIRED" },
      { status: 410 },
    );
  await assert.rejects(
    c.apiFile("/file"),
    (e) => e.status === 410 && e.code === "REPORT_EXPIRED",
  );
});
test("current-session 401 expires local authentication", async () => {
  const c = await client();
  c.setCsrf("same-session");
  globalThis.fetch = async () =>
    Response.json({ message: "Sign in" }, { status: 401 });
  await assert.rejects(c.apiFile("/file"), (e) => e.status === 401);
  assert.deepEqual(c.events, ["auth:expired"]);
});
test("late old-session 401 cannot clear newer login", async () => {
  const c = await client();
  c.setCsrf("old");
  let resolve;
  globalThis.fetch = () =>
    new Promise((r) => {
      resolve = r;
    });
  const pending = c.apiFile("/file");
  c.setCsrf("new");
  resolve(Response.json({ message: "old expired" }, { status: 401 }));
  await assert.rejects(pending);
  assert.deepEqual(c.events, []);
});
test("HTML success response is not downloaded", async () => {
  const c = await client();
  globalThis.fetch = async () =>
    new Response("<html>Error</html>", {
      headers: { "Content-Type": "text/html" },
    });
  await assert.rejects(c.apiFile("/file"), (e) => e.status === 502);
});
test("fake PDF magic is rejected", async () => {
  const c = await client();
  globalThis.fetch = async () =>
    new Response("fake pdf", {
      headers: { "Content-Type": "application/pdf" },
    });
  await assert.rejects(c.apiFile("/file"), (e) => e.status === 502);
});
test("oversized PDF is rejected", async () => {
  const c = await client();
  globalThis.fetch = async () =>
    new Response("%PDF-" + "x".repeat(20 * 1024 * 1024), {
      headers: { "Content-Type": "application/pdf" },
    });
  await assert.rejects(c.apiFile("/file"), (e) => e.status === 502);
});
test("network failure is a safe actionable error", async () => {
  const c = await client();
  globalThis.fetch = async () => {
    throw new TypeError("secret socket detail");
  };
  await assert.rejects(
    c.apiFile("/file"),
    (e) =>
      e.status === 0 &&
      e.code === "NETWORK_ERROR" &&
      !e.message.includes("secret"),
  );
});
test("aborted request does not trigger auth change or download", async () => {
  const c = await client(),
    controller = new AbortController();
  globalThis.fetch = async () => {
    controller.abort();
    return pdf();
  };
  await assert.rejects(
    c.apiFile("/file", { signal: controller.signal }),
    (e) => e.name === "AbortError",
  );
  assert.deepEqual(c.events, []);
});
test("non-JSON failure has a safe fallback", async () => {
  const c = await client();
  globalThis.fetch = async () =>
    new Response("<html>private error</html>", { status: 503 });
  await assert.rejects(
    c.apiFile("/file"),
    (e) => e.status === 503 && !e.message.includes("private"),
  );
});