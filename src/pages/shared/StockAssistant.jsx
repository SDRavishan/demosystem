import { useEffect, useRef, useState } from "react";
import { useUsers } from "../../context/UserContext";
import { useInventory } from "../../context/InventoryContext";

const MAX_MESSAGE_LENGTH = 2000;

const ROLE_DETAILS = {
  ADMIN: {
    subtitle:
      "Ask about inventory, requests and stock movements across all locations.",
    suggestions: [
      "Show low stock materials across all locations.",
      "Show pending material requests.",
      "Show today's stock transactions.",
    ],
    scope: "All storage locations",
  },

  STORE_MANAGER: {
    subtitle:
      "Ask about stock, requests and transfers at your assigned location.",
    suggestions: [
      "Show low stock materials in my location.",
      "Show pending material requests in my location.",
      "Show incoming stock transfers.",
    ],
  },

  PRODUCTION_MANAGER: {
    subtitle:
      "Ask about available stock and your own material requests.",
    suggestions: [
      "Show available materials in my location.",
      "Show low stock materials in my location.",
      "Show my pending material requests.",
    ],
  },
};

function ChatIcon({ className = "h-5 w-5" }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M21 11.5a8.3 8.3 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.3 8.3 0 0 1-3.8-.9L3 21l1.9-5.7a8.3 8.3 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.3 8.3 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8v.5Z" />
    </svg>
  );
}

function SendIcon() {
  return (
    <svg
      className="h-5 w-5"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m22 2-7 20-4-9-9-4 20-7Z" />
      <path d="M22 2 11 13" />
    </svg>
  );
}

function PlusIcon() {
  return (
    <svg
      className="h-4 w-4"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

function LocationIcon() {
  return (
    <svg
      className="h-5 w-5 shrink-0"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M20 10c0 6-8 11-8 11S4 16 4 10a8 8 0 1 1 16 0Z" />
      <circle cx="12" cy="10" r="2.5" />
    </svg>
  );
}

function timeText(value) {
  return new Date(value).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function cellText(value) {
  if (value === null || value === undefined || value === "") {
    return "-";
  }

  if (typeof value === "number") {
    return Number.isFinite(value)
      ? value.toLocaleString("en-GB", {
          maximumFractionDigits: 10,
        })
      : "-";
  }

  if (typeof value === "boolean") {
    return value ? "Yes" : "No";
  }

  return typeof value === "string" ? value : "-";
}

function statusClass(value) {
  const status = String(value ?? "")
    .trim()
    .toUpperCase()
    .replaceAll(" ", "_");

  if (
    ["NORMAL", "APPROVED", "RECEIVED"].includes(status)
  ) {
    return "bg-green-50 text-green-700";
  }

  if (["WARNING", "PENDING"].includes(status)) {
    return "bg-amber-50 text-amber-700";
  }

  if (
    ["LOW", "LOW_STOCK", "REJECTED", "ISSUE_REPORTED"].includes(
      status
    )
  ) {
    return "bg-red-50 text-red-600";
  }

  return "bg-blue-50 text-blue-700";
}

function statusText(value) {
  return String(value ?? "")
    .toLowerCase()
    .split("_")
    .map((word) =>
      word ? word[0].toUpperCase() + word.slice(1) : ""
    )
    .join(" ");
}

/*
Expected backend reply shape:

{
  text: "There are 2 low stock materials.",
  table: {
    title: "Low Stock Materials",
    columns: [
      { key: "materialName", label: "Material" },
      { key: "quantity", label: "Available" },
      { key: "unit", label: "Unit" },
      { key: "status", label: "Status" }
    ],
    rows: [
      {
        materialName: "Cotton Fabric",
        quantity: 100,
        unit: "m",
        status: "LOW"
      }
    ]
  },
  facts: [
    { label: "Shortfall", value: "50 m" }
  ],
  checkedAt: "2026-11-13T04:00:00.000Z"
}

table, facts and checkedAt are optional.
*/

function normalizeReply(reply) {
  if (
    !reply ||
    typeof reply.text !== "string" ||
    !reply.text.trim()
  ) {
    throw new Error(
      "The assistant returned an invalid response. Please try again."
    );
  }

  let table = null;

  if (reply.table) {
    const { columns, rows } = reply.table;

    if (
      !Array.isArray(columns) ||
      columns.length === 0 ||
      columns.some(
        (column) =>
          !column ||
          typeof column.key !== "string" ||
          typeof column.label !== "string"
      ) ||
      new Set(columns.map((column) => column.key)).size !==
        columns.length ||
      !Array.isArray(rows) ||
      rows.some(
        (row) =>
          !row ||
          typeof row !== "object" ||
          Array.isArray(row)
      )
    ) {
      throw new Error(
        "The assistant returned an invalid table. Please try again."
      );
    }

    table = {
      title:
        typeof reply.table.title === "string"
          ? reply.table.title
          : "Results",
      columns,
      rows,
    };
  }

  const facts = Array.isArray(reply.facts)
    ? reply.facts
        .filter(
          (fact) =>
            fact &&
            typeof fact.label === "string" &&
            ["string", "number"].includes(typeof fact.value)
        )
        .slice(0, 6)
    : [];

  const checkedAt =
    reply.checkedAt &&
    !Number.isNaN(new Date(reply.checkedAt).getTime())
      ? reply.checkedAt
      : null;

  return {
    text: reply.text.trim(),
    table,
    facts,
    checkedAt,
  };
}

function AssistantAnswer({ message }) {
  return (
    <div className="flex min-w-0 items-start gap-2 sm:gap-3">
      <div className="mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[#D6E0EE] bg-white text-[#315B91]">
        <ChatIcon className="h-4 w-4" />
      </div>

      <div className="min-w-0 max-w-[calc(100%-40px)] sm:max-w-[85%]">
        <div className="min-w-0 rounded-xl rounded-tl-sm border border-[#D6E0EE] bg-white p-4 shadow-sm">
          <p className="whitespace-pre-wrap break-words text-[14px] leading-6 text-[#102040]">
            {message.text}
          </p>

          {message.facts?.length > 0 && (
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
              {message.facts.map((fact, index) => (
                <div
                  key={index}
                  className="rounded-lg border border-[#D6E0EE] bg-[#F8FAFD] px-3 py-3"
                >
                  <p className="text-[12px] text-[#5F7399]">
                    {fact.label}
                  </p>

                  <p className="mt-1 break-words text-[16px] font-semibold text-[#102040]">
                    {cellText(fact.value)}
                  </p>
                </div>
              ))}
            </div>
          )}

          {message.table && (
            <div className="mt-4 overflow-hidden rounded-lg border border-[#D6E0EE]">
              <div className="border-b border-[#D6E0EE] px-4 py-3">
                <h3 className="text-[14px] font-semibold text-[#102040]">
                  {message.table.title}
                </h3>
              </div>

              <div
                className="max-h-[360px] overflow-auto"
                tabIndex={0}
                role="region"
                aria-label={message.table.title}
              >
                <table className="w-full min-w-[480px] border-collapse text-left">
                  <thead className="sticky top-0 bg-[#F4F6FA]">
                    <tr>
                      {message.table.columns.map((column) => (
                        <th
                          key={column.key}
                          scope="col"
                          className="whitespace-nowrap px-4 py-3 text-[12px] font-semibold text-[#102040]"
                        >
                          {column.label}
                        </th>
                      ))}
                    </tr>
                  </thead>

                  <tbody>
                    {message.table.rows.map((row, rowIndex) => (
                      <tr
                        key={rowIndex}
                        className="border-t border-[#D6E0EE]"
                      >
                        {message.table.columns.map((column) => (
                          <td
                            key={column.key}
                            className="px-4 py-3 text-[13px] text-[#102040]"
                          >
                            {column.key === "status" ? (
                              <span
                                className={`inline-flex whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-medium ${statusClass(
                                  row[column.key]
                                )}`}
                              >
                                {statusText(row[column.key]) || "-"}
                              </span>
                            ) : (
                              <span className="block max-w-[280px] whitespace-pre-wrap break-words">
                                {cellText(row[column.key])}
                              </span>
                            )}
                          </td>
                        ))}
                      </tr>
                    ))}

                    {message.table.rows.length === 0 && (
                      <tr>
                        <td
                          colSpan={message.table.columns.length}
                          className="px-4 py-8 text-center text-[13px] text-[#5F7399]"
                        >
                          No matching records found.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {message.checkedAt && (
            <p className="mt-3 text-[11px] text-[#5F7399]">
              Data checked:{" "}
              {new Date(message.checkedAt).toLocaleString("en-GB")}
            </p>
          )}
        </div>

        <p className="mt-1 px-1 text-[11px] text-[#5F7399]">
          {timeText(message.createdAt)}
        </p>
      </div>
    </div>
  );
}

function ChatContent({ Layout, role, user, onSend }) {
  const { locations } = useInventory();

  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [failedMessage, setFailedMessage] = useState(null);

  const inputRef = useRef(null);
  const scrollRef = useRef(null);
  const requestRef = useRef(null);
  const busyRef = useRef(false);
  const counterRef = useRef(0);

  const details = ROLE_DETAILS[role];
  const isAdmin = role === "ADMIN";

  const assignedLocation = (locations ?? []).find(
    (location) => location.code === user?.assignedLocation
  );

  const authorized =
    Boolean(details) &&
    Boolean(user?.id) &&
    user.role === role &&
    (isAdmin || Boolean(assignedLocation));

  const locationLabel = isAdmin
    ? "All Locations"
    : assignedLocation
      ? `${assignedLocation.code} - ${assignedLocation.name}`
      : "No location assigned";

  useEffect(() => {
    const container = scrollRef.current;

    if (container) {
      container.scrollTop = container.scrollHeight;
    }
  }, [messages, sending, error]);

  useEffect(() => {
    return () => {
      requestRef.current?.abort();
    };
  }, []);

  function nextId() {
    counterRef.current += 1;

    return `message-${Date.now()}-${counterRef.current}`;
  }

  function chooseSuggestion(text) {
    if (busyRef.current) return;

    setDraft(text);
    setError("");
    inputRef.current?.focus();
  }

  function newChat() {
    requestRef.current?.abort();
    requestRef.current = null;
    busyRef.current = false;

    setMessages([]);
    setDraft("");
    setSending(false);
    setError("");
    setFailedMessage(null);

    inputRef.current?.focus();
  }

  async function sendMessage(text, retryId = null) {
    if (!authorized || busyRef.current) return;

    const content = text.trim();

    if (!content) return;

    if (content.length > MAX_MESSAGE_LENGTH) {
      setError(
        `Please keep your message within ${MAX_MESSAGE_LENGTH} characters.`
      );
      return;
    }

    const userMessage = {
      id: nextId(),
      role: "user",
      text: content,
      createdAt: new Date().toISOString(),
      status: "sending",
    };

    const controller = new AbortController();

    requestRef.current = controller;
    busyRef.current = true;

    setSending(true);
    setError("");
    setFailedMessage(null);

    if (!retryId) {
      setDraft("");
    }

    setMessages((previous) => [
      ...previous.filter((message) => message.id !== retryId),
      userMessage,
    ]);

    // Do not send failed messages as conversation history.
    const history = messages
      .filter(
        (message) =>
          message.status !== "failed" &&
          message.id !== retryId
      )
      .map((message) => ({
        role: message.role,
        text: message.text,
      }));

    try {
      if (typeof onSend !== "function") {
        throw new Error(
          "The AI backend is not connected yet. Live inventory answers will be available after backend integration."
        );
      }

      /*
        Future backend integration:

        onSend({
          message,
          history,
          signal
        })

        The backend must obtain the user identity from
        verified authentication and enforce permissions.
      */
      const result = await onSend({
        message: content,
        history,
        signal: controller.signal,
      });

      if (
        controller.signal.aborted ||
        requestRef.current !== controller
      ) {
        return;
      }

      const reply = normalizeReply(result);

      setMessages((previous) => [
        ...previous.map((message) =>
          message.id === userMessage.id
            ? { ...message, status: "sent" }
            : message
        ),
        {
          id: nextId(),
          role: "assistant",
          ...reply,
          createdAt: new Date().toISOString(),
          status: "sent",
        },
      ]);
    } catch (caught) {
      if (
        controller.signal.aborted ||
        requestRef.current !== controller
      ) {
        return;
      }

      setMessages((previous) =>
        previous.map((message) =>
          message.id === userMessage.id
            ? { ...message, status: "failed" }
            : message
        )
      );

      setFailedMessage({
        id: userMessage.id,
        text: content,
      });

      setError(
        caught instanceof Error
          ? caught.message
          : "Could not get a response. Please try again."
      );
    } finally {
      if (requestRef.current === controller) {
        requestRef.current = null;
        busyRef.current = false;
        setSending(false);
      }
    }
  }

  function handleSubmit(event) {
    event.preventDefault();
    sendMessage(draft);
  }

  function handleKeyDown(event) {
    if (
      event.key === "Enter" &&
      !event.shiftKey &&
      !event.nativeEvent.isComposing
    ) {
      event.preventDefault();
      sendMessage(draft);
    }
  }

  if (!authorized) {
    return (
      <Layout>
        <div className="rounded-xl border border-[#D6E0EE] bg-white p-6 shadow-sm">
          <h1 className="text-[22px] font-semibold text-[#102040]">
            Stock Assistant Unavailable
          </h1>

          <p className="mt-2 text-[14px] text-[#5F7399]">
            Please sign in with the correct account. Store and
            production managers must have a valid assigned
            storage location.
          </p>
        </div>
      </Layout>
    );
  }

  return (
    <Layout>
      <div className="w-full pb-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-[30px] font-semibold text-[#102040] sm:text-[32px]">
              Stock Assistant
            </h1>

            <p className="mt-1 text-[14px] text-[#5F7399]">
              {details.subtitle}
            </p>
          </div>

          <div className="flex items-center gap-2 rounded-xl border border-[#DCE8FC] bg-[#EAF2FE] px-4 py-3 text-[13px] font-medium text-[#315B91]">
            <LocationIcon />
            <span>{locationLabel}</span>
          </div>
        </div>

        <section
          aria-label="Stock assistant chat"
          className="mt-6 flex h-[calc(100dvh-230px)] min-h-[520px] flex-col overflow-hidden rounded-xl border border-[#D6E0EE] bg-white shadow-sm"
        >
          {/* Chat header */}
          <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[#D6E0EE] px-4 py-4 sm:px-5">
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#EAF2FE] text-[#315B91]">
                <ChatIcon className="h-[18px] w-[18px]" />
              </div>

              <div className="min-w-0">
                <h2 className="text-[15px] font-semibold text-[#102040] sm:text-[17px]">
                  Inventory Assistant
                </h2>

                <p className="mt-0.5 text-[11px] text-[#5F7399] sm:text-[12px]">
                  Answers based on your permitted inventory data
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={newChat}
              className="flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-[#D6E0EE] bg-white px-3 text-[12px] font-medium text-[#315B91] transition-colors hover:bg-[#F4F8FC]"
            >
              <PlusIcon />
              New Chat
            </button>
          </div>

          {/* Scrollable conversation */}
          <div
            ref={scrollRef}
            role="log"
            aria-label="Conversation"
            aria-live="polite"
            aria-relevant="additions text"
            aria-busy={sending}
            className="min-h-0 flex-1 overflow-y-auto bg-[#FBFCFE] px-4 py-5 sm:px-5"
          >
            {messages.length === 0 ? (
              <div className="flex min-h-full items-center justify-center">
                <div className="w-full max-w-[570px] py-8 text-center">
                  <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl border border-[#D6E0EE] bg-white text-[#315B91]">
                    <ChatIcon className="h-5 w-5" />
                  </div>

                  <h3 className="mt-4 text-[22px] font-semibold text-[#102040]">
                    How can I help?
                  </h3>

                  <p className="mx-auto mt-2 max-w-[440px] text-[13px] leading-6 text-[#5F7399]">
                    Ask about the inventory information available
                    to your account in English, Sinhala or Singlish.
                  </p>

                  <div className="mt-6 space-y-3 text-left">
                    {details.suggestions.map((suggestion) => (
                      <button
                        key={suggestion}
                        type="button"
                        onClick={() => chooseSuggestion(suggestion)}
                        className="block w-full rounded-lg border border-[#D6E0EE] bg-white px-4 py-3 text-[13px] text-[#102040] transition-colors hover:border-[#A8C5F9] hover:bg-[#F2F7FF]"
                      >
                        {suggestion}
                      </button>
                    ))}
                  </div>

                  <p className="mt-5 text-[11px] text-[#5F7399]">
                    {isAdmin
                      ? details.scope
                      : `Access limited to ${assignedLocation.name}.`}
                  </p>
                </div>
              </div>
            ) : (
              <div className="space-y-5">
                {messages.map((message) =>
                  message.role === "user" ? (
                    <div
                      key={message.id}
                      className="flex justify-end"
                    >
                      <div className="max-w-[88%] sm:max-w-[75%]">
                        <div className="rounded-xl rounded-tr-sm bg-[#E5EFFD] px-4 py-3">
                          <p className="whitespace-pre-wrap break-words text-[14px] leading-6 text-[#102040]">
                            {message.text}
                          </p>
                        </div>

                        <p
                          className={`mt-1 text-right text-[11px] ${
                            message.status === "failed"
                              ? "text-red-600"
                              : "text-[#5F7399]"
                          }`}
                        >
                          {timeText(message.createdAt)}
                          {message.status === "failed"
                            ? " · No response"
                            : ""}
                        </p>
                      </div>
                    </div>
                  ) : (
                    <AssistantAnswer
                      key={message.id}
                      message={message}
                    />
                  )
                )}

                {sending && (
                  <div
                    role="status"
                    className="flex items-center gap-3 text-[#5F7399]"
                  >
                    <div className="flex h-8 w-8 items-center justify-center rounded-full border border-[#D6E0EE] bg-white">
                      <ChatIcon className="h-4 w-4" />
                    </div>

                    <p className="animate-pulse text-[13px]">
                      Checking your request...
                    </p>
                  </div>
                )}
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="mt-5 rounded-lg border border-red-100 bg-red-50 px-4 py-3"
              >
                <p className="text-[13px] leading-6 text-red-700">
                  {error}
                </p>

                {failedMessage &&
                  typeof onSend === "function" && (
                    <button
                      type="button"
                      disabled={sending}
                      onClick={() =>
                        sendMessage(
                          failedMessage.text,
                          failedMessage.id
                        )
                      }
                      className="mt-2 rounded-md border border-red-200 bg-white px-3 py-1.5 text-[12px] font-medium text-red-700 hover:bg-red-100 disabled:opacity-50"
                    >
                      Retry
                    </button>
                  )}
              </div>
            )}
          </div>

          {/* Message composer */}
          <div className="shrink-0 border-t border-[#D6E0EE] bg-white px-4 py-4 sm:px-5">
            {messages.length > 0 && (
              <div className="mb-3 flex flex-wrap gap-2">
                {details.suggestions.map((suggestion) => (
                  <button
                    key={suggestion}
                    type="button"
                    disabled={sending}
                    onClick={() => chooseSuggestion(suggestion)}
                    className="rounded-full border border-[#D6E0EE] bg-white px-3 py-1.5 text-[11px] text-[#315B91] transition-colors hover:bg-[#EAF2FE] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {suggestion}
                  </button>
                ))}
              </div>
            )}

            <form onSubmit={handleSubmit}>
              <label htmlFor="assistant-message" className="sr-only">
                Your message
              </label>

              <div className="flex items-end gap-3">
                <textarea
                  ref={inputRef}
                  id="assistant-message"
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={handleKeyDown}
                  rows={2}
                  maxLength={MAX_MESSAGE_LENGTH}
                  placeholder="Ask in English, Sinhala or Singlish..."
                  disabled={sending}
                  aria-describedby="assistant-input-help"
                  className="min-h-[52px] min-w-0 flex-1 resize-none rounded-lg border border-[#D6E0EE] bg-white px-3 py-3 text-[13px] leading-5 text-[#102040] outline-none placeholder:text-[#8B9BB5] focus:border-[#2563EB] disabled:bg-[#F4F6FA]"
                />

                <button
                  type="submit"
                  disabled={sending || !draft.trim()}
                  aria-label="Send message"
                  title="Send message"
                  className="flex h-[48px] w-[48px] shrink-0 items-center justify-center rounded-lg bg-[#2563EB] text-white transition-colors hover:bg-[#1D4ED8] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <SendIcon />
                </button>
              </div>

              <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                <p
                  id="assistant-input-help"
                  className="text-[10px] text-[#5F7399] sm:text-[11px]"
                >
                  Enter to send · Shift + Enter for a new line
                </p>

                <span className="text-[10px] text-[#5F7399]">
                  {draft.length}/{MAX_MESSAGE_LENGTH}
                </span>
              </div>
            </form>

            <p className="mt-2 text-[10px] leading-5 text-[#5F7399] sm:text-[11px]">
              Read-only assistant. Stock changes must be made
              through the relevant screens.
            </p>
          </div>
        </section>
      </div>
    </Layout>
  );
}

export default function StockAssistant({ Layout, role, onSend }) {
  const { loggedUser } = useUsers();

  const sessionKey = [
    loggedUser?.id,
    loggedUser?.role,
    loggedUser?.assignedLocation,
    role,
  ].join(":");

  return (
    <ChatContent
      key={sessionKey}
      Layout={Layout}
      role={role}
      user={loggedUser}
      onSend={onSend}
    />
  );
}