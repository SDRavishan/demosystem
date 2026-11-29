import { useEffect, useRef, useState } from "react";
import { useUsers } from "../../context/UserContext";
import { api } from "../../services/api";
const roles = ["ADMIN", "STORE_MANAGER", "PRODUCTION_MANAGER"];
const suggestions = [
  "Show low stock materials",
  "Show current stock",
  "Show stock summary",
  "Show warning stock",
];
const badge = {
  NORMAL: "bg-green-50 text-green-700",
  WARNING: "bg-amber-50 text-amber-700",
  LOW: "bg-red-50 text-red-600",
};
const statusText = { NORMAL: "Normal", WARNING: "Warning", LOW: "Low Stock" };
const value = (item) =>
  typeof item === "number"
    ? new Intl.NumberFormat("en-GB", { maximumFractionDigits: 3 }).format(item)
    : String(item ?? "-");
const time = (item) =>
  new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Colombo",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(item));
function Result({ result }) {
  return (
    <div className="min-w-0">
      <p className="whitespace-pre-wrap text-[14px] leading-6">
        {result.reply}
      </p>
      {result.rows.length > 0 && (
        <div className="mt-3 max-h-[360px] overflow-auto rounded-lg border border-[var(--border)]">
          <table className="w-full min-w-[700px] text-left text-[13px]">
            <thead className="sticky top-0 bg-[#EDF2F8]">
              <tr>
                {result.columns.map(([key, label]) => (
                  <th
                    key={key}
                    className="whitespace-nowrap px-3 py-3 font-semibold"
                    scope="col"
                  >
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {result.rows.map((row, index) => (
                <tr
                  key={index}
                  className="border-t border-[var(--border)] bg-white"
                >
                  {result.columns.map(([key]) => (
                    <td key={key} className="px-3 py-3 align-top">
                      {key === "status" ? (
                        <span
                          className={`whitespace-nowrap rounded-full px-3 py-1 text-[12px] font-medium ${badge[row[key]] || "bg-gray-50"}`}
                        >
                          {statusText[row[key]] || value(row[key])}
                        </span>
                      ) : (
                        <span
                          className={
                            typeof row[key] === "number"
                              ? "font-semibold tabular-nums"
                              : "break-words"
                          }
                        >
                          {value(row[key])}
                        </span>
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-3 text-[12px] text-[var(--secondary)]">
        Stock scope: {result.scope === "ALL" ? "All Locations" : result.scope} ·
        Updated {time(result.asOf)} (Sri Lanka)
      </p>
      <p className="mt-1 text-[12px] text-[var(--secondary)]">
        {result.kind === "SUMMARY"
          ? `${value(result.total)} matching material/location stock records.`
          : `Showing ${result.rows.length} of ${value(result.total)} matching stock records.`}
        {result.hasMore
          ? " Narrow the question to one material or location to see the remaining results."
          : ""}
      </p>
    </div>
  );
}
function AssistantSession({ Layout, role, user }) {
  const [messages, setMessages] = useState([]),
    [input, setInput] = useState(""),
    [language, setLanguage] = useState("AUTO"),
    [sending, setSending] = useState(false),
    [error, setError] = useState("");
  const alive = useRef(true),
    serial = useRef(0),
    controller = useRef(null),
    saving = useRef(false),
    end = useRef(null);
  const authorized =
    Boolean(user?.id) &&
    roles.includes(role) &&
    user.role === role &&
    (role === "ADMIN" || Boolean(user.assignedLocation));
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      controller.current?.abort();
    };
  }, []);
  useEffect(() => {
    end.current?.scrollIntoView?.({ behavior: "smooth", block: "end" });
  }, [messages, sending]);
  function clearChat() {
    ++serial.current;
    controller.current?.abort();
    saving.current = false;
    setSending(false);
    setMessages([]);
    setError("");
    setInput("");
  }
  async function send(text = input) {
    const message = text.trim();
    if (!authorized || saving.current || !message) return;
    if (message.length > 500) {
      setError("Keep your stock question within 500 characters.");
      return;
    }
    if (
      /password|passwd|credential|secret|api[ _-]?key|token|cookie|session|username|email|contact|phone|login|මුරපද|රහස්/i.test(
        message,
      )
    ) {
      setError(
        "Ask about current stock only. Do not enter personal or login information.",
      );
      return;
    }
    saving.current = true;
    setSending(true);
    setError("");
    setInput("");
    const operation = ++serial.current,
      c = new AbortController();
    controller.current = c;
    const timeout = setTimeout(() => c.abort(), 30000);
    setMessages((previous) => [
      ...previous.slice(-38),
      { id: `${operation}-q`, type: "question", text: message },
    ]);
    try {
      const result = await api("/stock-assistant/messages", {
        method: "POST",
        body: { message, language },
        signal: c.signal,
      });
      if (alive.current && operation === serial.current)
        setMessages((previous) => [
          ...previous,
          { id: `${operation}-a`, type: "answer", result: result.message },
        ]);
    } catch (err) {
      if (alive.current && operation === serial.current) {
        if ([401, 403].includes(err.status)) setMessages([]);
        setError(
          err.name === "AbortError"
            ? "The request timed out. Please try again later."
            : err.message ||
                "The assistant could not complete this stock question.",
        );
      }
    } finally {
      clearTimeout(timeout);
      if (alive.current && operation === serial.current) {
        saving.current = false;
        setSending(false);
      }
    }
  }
  if (!authorized)
    return (
      <Layout>
        <div className="rounded-xl bg-white p-6 shadow-sm">
          <h1 className="text-[24px] font-semibold text-[var(--dark)]">
            Stock Assistant Unavailable
          </h1>
          <p className="mt-2 text-[14px] text-[var(--secondary)]">
            Sign in with the correct role. Managers must have an assigned
            storage location.
          </p>
        </div>
      </Layout>
    );
  return (
    <Layout>
      <div className="flex min-h-[650px] flex-col pb-5 text-[var(--dark)]">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-[32px] font-semibold">Stock Assistant</h1>
            <p className="mt-1 text-[14px] text-[var(--secondary)]">
              Ask about current materials, quantities and stock levels.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <span className="rounded-lg bg-[#EAF2FE] px-3 py-2 text-[13px] text-[#315B91]">
              {role === "ADMIN"
                ? "All Locations"
                : `${user.assignedLocation}${user.locationName ? ` - ${user.locationName}` : ""}`}
            </span>
            <button
              type="button"
              onClick={clearChat}
              disabled={!messages.length && !sending}
              className="rounded-lg border border-[var(--border)] bg-white px-4 py-2 text-[13px] text-[#315B91] disabled:opacity-50"
            >
              Clear Chat
            </button>
          </div>
        </div>
        <section className="mt-5 flex flex-1 flex-col overflow-hidden rounded-xl border border-[var(--border)] bg-white shadow-sm">
          <div className="flex items-center gap-3 border-b border-[var(--border)] px-5 py-4">
            <span
              className="material-symbols-outlined text-[22px] text-[#315B91]"
              aria-hidden="true"
            >
              manage_search
            </span>
            <div>
              <h2 className="text-[16px] font-semibold">Current Stock Help</h2>
              <p className="mt-1 text-[12px] text-[var(--secondary)]">
                Read-only stock information for your permitted locations.
              </p>
            </div>
          </div>
          <div
            className="max-h-[calc(100vh-360px)] min-h-[330px] flex-1 overflow-y-auto px-4 py-5 sm:px-5"
            aria-live="polite"
            aria-busy={sending}
          >
            {messages.length === 0 ? (
              <div className="mx-auto max-w-[650px] py-8 text-center">
                <span
                  className="material-symbols-outlined text-[30px] text-[#6B82AB]"
                  aria-hidden="true"
                >
                  search
                </span>
                <h3 className="mt-3 text-[21px] font-semibold">
                  How can I help with your stock?
                </h3>
                <p className="mt-2 text-[14px] leading-6 text-[var(--secondary)]">
                  Ask for available quantity, minimum stock or a stock summary.
                  Include a material code or exact name for specific items.
                </p>
                <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {suggestions.map((text) => (
                    <button
                      key={text}
                      type="button"
                      onClick={() => send(text)}
                      disabled={sending}
                      className="rounded-lg border border-[var(--border)] bg-[#FAFCFF] px-4 py-3 text-left text-[13px] hover:bg-[#EAF2FE] disabled:opacity-50"
                    >
                      {text}
                    </button>
                  ))}
                </div>
                <p className="mt-4 text-[12px] text-[var(--secondary)]">
                  English, Sinhala and Singlish questions are supported. Simple,
                  complete questions work best.
                </p>
              </div>
            ) : (
              messages.map((item) => (
                <div
                  key={item.id}
                  className={`mb-5 flex ${item.type === "question" ? "justify-end" : "justify-start"}`}
                >
                  <div
                    className={
                      item.type === "question"
                        ? "max-w-[85%] rounded-xl bg-[#EAF2FE] px-4 py-3 text-[14px] leading-6"
                        : "w-full min-w-0 rounded-xl border border-[var(--border)] bg-[#FAFCFF] px-4 py-4"
                    }
                  >
                    <p className="mb-2 text-[12px] font-semibold text-[#5F7399]">
                      {item.type === "question" ? "You" : "Stock Assistant"}
                    </p>
                    {item.type === "question" ? (
                      <p className="whitespace-pre-wrap break-words">
                        {item.text}
                      </p>
                    ) : (
                      <Result result={item.result} />
                    )}
                  </div>
                </div>
              ))
            )}
            {sending && (
              <p
                role="status"
                className="py-3 text-[13px] text-[var(--secondary)]"
              >
                Checking current stock…
              </p>
            )}
            <div ref={end} />
          </div>
          <div className="border-t border-[var(--border)] px-4 py-4 sm:px-5">
            {error && (
              <p
                role="alert"
                className="mb-3 rounded-lg bg-red-50 px-3 py-3 text-[13px] text-red-700"
              >
                {error}
              </p>
            )}
            <form
              onSubmit={(event) => {
                event.preventDefault();
                send();
              }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="stock-question"
                  className="text-[13px] font-medium"
                >
                  Your stock question
                </label>
                <select
                  aria-label="Reply language"
                  value={language}
                  onChange={(event) => setLanguage(event.target.value)}
                  disabled={sending}
                  className="rounded-md border border-[var(--border)] bg-white px-2 py-1 text-[12px]"
                >
                  <option value="AUTO">Reply language: Auto</option>
                  <option value="ENGLISH">English</option>
                  <option value="SINGLISH">Singlish</option>
                  <option value="SINHALA">සිංහල</option>
                </select>
              </div>
              <div className="mt-2 flex items-end gap-3">
                <textarea
                  id="stock-question"
                  value={input}
                  onChange={(event) => {
                    setInput(event.target.value);
                    setError("");
                  }}
                  onKeyDown={(event) => {
                    if (
                      event.key === "Enter" &&
                      !event.shiftKey &&
                      !event.nativeEvent?.isComposing
                    ) {
                      event.preventDefault();
                      send();
                    }
                  }}
                  rows={2}
                  maxLength={500}
                  disabled={sending}
                  autoComplete="off"
                  placeholder="Ask about stock, e.g. M001 quantity or show low stock materials…"
                  className="min-w-0 flex-1 resize-none rounded-lg border border-[var(--border)] bg-white px-3 py-3 text-[14px] outline-none focus:border-[#2563EB] disabled:bg-gray-50"
                />
                <button
                  type="submit"
                  disabled={sending || !input.trim()}
                  className="flex h-[47px] items-center gap-2 rounded-lg bg-[#2563EB] px-5 text-[14px] font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-50"
                >
                  <span
                    className="material-symbols-outlined text-[19px]"
                    aria-hidden="true"
                  >
                    send
                  </span>
                  Send
                </button>
              </div>
              <div className="mt-2 flex flex-wrap justify-between gap-2 text-[12px] text-[var(--secondary)]">
                <p>
                  Stock questions only. Do not enter personal or login
                  information.
                </p>
                <span>{input.length}/500</span>
              </div>
            </form>
          </div>
        </section>
      </div>
    </Layout>
  );
}
export default function StockAssistant({ Layout, role }) {
  const { loggedUser } = useUsers();
  const scope = [
    loggedUser?.id,
    loggedUser?.role,
    loggedUser?.assignedLocation,
    role,
  ].join(":");
  return (
    <AssistantSession
      key={scope}
      Layout={Layout}
      role={role}
      user={loggedUser}
    />
  );
}