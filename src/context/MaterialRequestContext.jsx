import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { useUsers } from "./UserContext";
import { api } from "../services/api";
import {
  requestPendingKey,
  readRequestPending,
  persistRequestPending,
  sameRequestOperation,
  requestRejectionIsFinal,
  isConfirmedRequestResult,
} from "../services/material-request-state";

const MaterialRequestContext = createContext(null);
export function MaterialRequestProvider({ children }) {
  const { loggedUser } = useUsers();
  const scope = loggedUser
    ? `${loggedUser.id}:${loggedUser.role}:${loggedUser.assignedLocation ?? ""}`
    : "signed-out";
  return (
    <RequestSession key={scope} user={loggedUser}>
      {children}
    </RequestSession>
  );
}
function RequestSession({ user, children }) {
  const [requests, setRequests] = useState([]),
    [requestsLoading, setLoading] = useState(Boolean(user)),
    [loadError, setLoadError] = useState("");
  const [operationSaving, setSaving] = useState(false);
  const [recovered] = useState(() => {
    if (!["STORE_MANAGER", "PRODUCTION_MANAGER"].includes(user?.role))
      return { operation: null, error: "" };
    try {
      return { operation: readRequestPending(sessionStorage, user), error: "" };
    } catch {
      return {
        operation: null,
        error:
          "An unresolved request could not be read. Contact the administrator before submitting another operation. Do not clear browser storage.",
      };
    }
  });
  const [pendingOperation, setPending] = useState(recovered.operation),
    [pendingError, setPendingError] = useState(recovered.error);
  const pendingRef = useRef(recovered.operation),
    savingRef = useRef(false),
    alive = useRef(true),
    serial = useRef(0),
    controllerRef = useRef(null),
    channel = useRef(null);
  const userId = user?.id;
  const refreshRequests = useCallback(async () => {
    if (!userId) return;
    const requestNumber = ++serial.current;
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setLoading(true);
    try {
      const collected = [];
      let beforeId = null;
      do {
        const result = await api(
          `/material-requests?limit=250${beforeId ? `&beforeId=${beforeId}` : ""}`,
          { signal: controller.signal },
        );
        collected.push(...result.requests);
        const next = result.hasMore ? result.nextBeforeId : null;
        if (next && beforeId && next >= beforeId)
          throw new Error("Invalid request pagination. Refresh the list.");
        beforeId = next;
      } while (beforeId);
      if (alive.current && requestNumber === serial.current) {
        setRequests(collected);
        setLoadError("");
      }
    } catch (error) {
      if (
        alive.current &&
        error.name !== "AbortError" &&
        requestNumber === serial.current
      )
        setLoadError(error.message);
    } finally {
      if (alive.current && requestNumber === serial.current) setLoading(false);
    }
  }, [userId]);
  useEffect(() => {
    alive.current = true;
    const startup = setTimeout(refreshRequests, 0);
    const refresh = () => {
      if (document.visibilityState !== "hidden") refreshRequests();
    };
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    if (typeof BroadcastChannel !== "undefined") {
      channel.current = new BroadcastChannel(
        "sumithra-material-requests-changed",
      );
      channel.current.onmessage = refresh;
    }
    const timer = setInterval(refresh, 30000);
    return () => {
      alive.current = false;
      clearTimeout(startup);
      clearInterval(timer);
      controllerRef.current?.abort();
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
      channel.current?.close();
      channel.current = null;
    };
  }, [refreshRequests]);
  async function sendOperation(pending) {
    if (savingRef.current)
      throw new Error("A request operation is already being saved.");
    savingRef.current = true;
    setSaving(true);
    const controller = new AbortController(),
      timer = setTimeout(() => controller.abort(), 30000);
    let confirmed = false;
    try {
      let durable;
      try {
        durable = persistRequestPending(sessionStorage, user, pending);
      } catch {
        throw Object.assign(
          new Error(
            "Browser storage is unavailable. This attempt was not sent. Enable session storage and retry.",
          ),
          { status: 400, code: "REQUEST_STORAGE_UNAVAILABLE" },
        );
      }
      pendingRef.current = durable;
      setPending(durable);
      setPendingError("");
      const path =
        pending.kind === "SUBMIT"
          ? "/material-requests"
          : `/material-requests/${encodeURIComponent(pending.targetId)}/status`;
      const result = await api(path, {
        method: pending.kind === "SUBMIT" ? "POST" : "PUT",
        body: pending.body,
        signal: controller.signal,
      });
      if (!isConfirmedRequestResult(pending, result))
        throw new Error(
          "Unexpected server response. Retry the saved request to confirm its outcome.",
        );
      confirmed = true;
      pendingRef.current = null;
      try {
        sessionStorage.removeItem(requestPendingKey(user));
      } catch {
        /* A leftover intent can safely replay. */
      }
      if (alive.current) {
        // Invalidate older loads before merging the acknowledged result.
        ++serial.current;
        controllerRef.current?.abort();
        setPending(null);
        setPendingError("");
        setRequests((previous) => [
          result.request,
          ...previous.filter((item) => item.id !== result.request.id),
        ]);
        channel.current?.postMessage("changed");
        window.dispatchEvent(new Event("inventory:material-requests-changed"));
        await refreshRequests();
      }
      return result.request;
    } catch (error) {
      if (!confirmed) {
        if (requestRejectionIsFinal(error, pending)) {
          pendingRef.current = null;
          try {
            sessionStorage.removeItem(requestPendingKey(user));
          } catch {
            /* Same-key replay remains safe. */
          }
          if (alive.current) {
            setPending(null);
            setPendingError("");
          }
          if (
            [
              "REQUEST_ALREADY_REVIEWED",
              "REQUEST_CHANGED",
              "REQUEST_NOT_FOUND",
            ].includes(error.code) &&
            alive.current
          )
            await refreshRequests();
        } else {
          const unresolved = { ...pending, uncertain: true };
          pendingRef.current = unresolved;
          try {
            sessionStorage.setItem(
              requestPendingKey(user),
              JSON.stringify(unresolved),
            );
          } catch {
            /* Preserve in memory. */
          }
          if (alive.current) {
            setPending(unresolved);
            setPendingError(
              "The save outcome is not confirmed. Retry this same saved operation before entering another one.",
            );
          }
          error.requestPending = true;
        }
      }
      if (error.name === "AbortError")
        throw Object.assign(
          new Error(
            "The request timed out. Retry the saved operation to confirm its outcome.",
          ),
          { requestPending: true },
        );
      throw error;
    } finally {
      clearTimeout(timer);
      savingRef.current = false;
      if (alive.current) setSaving(false);
    }
  }
  function prepareOperation(kind, body, targetId) {
    if (recovered.error) throw new Error(recovered.error);
    const proposed = { kind, body, ...(targetId ? { targetId } : {}) };
    const pending = pendingRef.current;
    if (pending && !sameRequestOperation(pending, proposed))
      throw new Error(
        "Resolve the saved operation before submitting a different request or decision.",
      );
    return (
      pending ?? {
        ...proposed,
        body: { ...body, requestId: crypto.randomUUID() },
        uncertain: false,
      }
    );
  }
  async function submitRequest(form) {
    if (user?.role !== "PRODUCTION_MANAGER")
      throw new Error("Only Production Managers can submit material requests.");
    const body = {
      locationCode: user.assignedLocation,
      materialCode: form.materialCode,
      quantity: Number(form.quantity),
      requiredDate: form.requiredDate,
      reason: String(form.reason ?? "").trim(),
    };
    return sendOperation(prepareOperation("SUBMIT", body));
  }
  async function updateRequestStatus(id, status) {
    if (user?.role !== "STORE_MANAGER")
      throw new Error("Only Store Managers can review material requests.");
    const request = requests.find(
      (item) => item.id === id && item.locationCode === user.assignedLocation,
    );
    if (!request)
      throw new Error(
        "Refresh and select a request from your assigned location.",
      );
    return sendOperation(
      prepareOperation(
        "REVIEW",
        {
          locationCode: user.assignedLocation,
          status,
          version: request.version,
        },
        id,
      ),
    );
  }
  async function retryPendingOperation() {
    if (!pendingRef.current)
      throw new Error("No saved operation is available.");
    return sendOperation(pendingRef.current);
  }
  return (
    <MaterialRequestContext.Provider
      value={{
        requests,
        requestsLoading,
        loadError,
        refreshRequests,
        submitRequest,
        updateRequestStatus,
        operationSaving,
        pendingOperation,
        pendingError,
        retryPendingOperation,
      }}
    >
      {children}
    </MaterialRequestContext.Provider>
  );
}
export function useMaterialRequests() {
  const context = useContext(MaterialRequestContext);
  if (!context)
    throw new Error(
      "useMaterialRequests must be used inside MaterialRequestProvider",
    );
  return context;
}
