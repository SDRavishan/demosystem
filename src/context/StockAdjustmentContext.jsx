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
import { useWarehouseStock } from "./WarehouseStockContext";
import {
  adjustmentPendingKey,
  readAdjustmentPending,
  persistAdjustmentPending,
  sameAdjustmentOperation,
  adjustmentRejectionIsFinal,
  isConfirmedAdjustmentResult,
} from "../services/adjustment-state";

const StockAdjustmentContext = createContext(null);
export function StockAdjustmentProvider({ children }) {
  const { loggedUser } = useUsers();
  const scope = loggedUser
    ? `${loggedUser.id}:${loggedUser.role}:${loggedUser.role === "ADMIN" ? "ALL" : (loggedUser.assignedLocation ?? "")}`
    : "signed-out";
  return (
    <AdjustmentSession key={scope} user={loggedUser}>
      {children}
    </AdjustmentSession>
  );
}
function AdjustmentSession({ user, children }) {
  const { notifyStockChanged } = useWarehouseStock();
  const [requests, setRequests] = useState([]),
    [requestsLoading, setLoading] = useState(
      Boolean(user && user.role !== "PRODUCTION_MANAGER"),
    ),
    [loadError, setLoadError] = useState("");
  const [operationSaving, setSaving] = useState(false);
  const [recovered] = useState(() => {
    if (!["STORE_MANAGER", "ADMIN"].includes(user?.role))
      return { operation: null, error: "" };
    try {
      return {
        operation: readAdjustmentPending(sessionStorage, user),
        error: "",
      };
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
  const role = user?.role;
  const refreshRequests = useCallback(async () => {
    if (!userId || !["ADMIN", "STORE_MANAGER"].includes(role)) return;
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
          `/stock-adjustments?limit=250${beforeId ? `&beforeId=${beforeId}` : ""}`,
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
  }, [userId, role]);
  useEffect(() => {
    alive.current = true;
    const startup = setTimeout(refreshRequests, 0);
    const refresh = () => {
      if (!savingRef.current && document.visibilityState !== "hidden")
        refreshRequests();
    };
    const stockChannel =
      typeof BroadcastChannel !== "undefined"
        ? new BroadcastChannel("sumithra-stock-changed")
        : null;
    if (stockChannel) stockChannel.onmessage = refresh;
    window.addEventListener("inventory:stock-changed", refresh);
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    if (typeof BroadcastChannel !== "undefined") {
      channel.current = new BroadcastChannel(
        "sumithra-stock-adjustments-changed",
      );
      channel.current.onmessage = refresh;
    }
    const timer = setInterval(refresh, 30000);
    return () => {
      alive.current = false;
      clearTimeout(startup);
      clearInterval(timer);
      controllerRef.current?.abort();
      stockChannel?.close();
      window.removeEventListener("inventory:stock-changed", refresh);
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
        durable = persistAdjustmentPending(sessionStorage, user, pending);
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
          ? "/stock-adjustments"
          : `/stock-adjustments/${encodeURIComponent(pending.targetId)}/status`;
      const result = await api(path, {
        method: pending.kind === "SUBMIT" ? "POST" : "PUT",
        body: pending.body,
        signal: controller.signal,
      });
      if (!isConfirmedAdjustmentResult(pending, result))
        throw new Error(
          "Unexpected server response. Retry the saved request to confirm its outcome.",
        );
      confirmed = true;
      pendingRef.current = null;
      try {
        sessionStorage.removeItem(adjustmentPendingKey(user));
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
        window.dispatchEvent(new Event("inventory:stock-adjustments-changed"));
        // The DB acknowledgement settles the operation. Refresh in the background
        // so a later read outage cannot leave the confirmed save stuck on Saving.
        if (result.request.status === "APPROVED")
          void notifyStockChanged().catch(() => {
            if (alive.current)
              setLoadError(
                "Adjustment saved, but stock refresh failed. Refresh the page to reload current figures.",
              );
          });
        void refreshRequests();
      }
      return result.request;
    } catch (error) {
      if (!confirmed) {
        if (adjustmentRejectionIsFinal(error, pending)) {
          pendingRef.current = null;
          try {
            sessionStorage.removeItem(adjustmentPendingKey(user));
          } catch {
            /* Same-key replay remains safe. */
          }
          if (alive.current) {
            setPending(null);
            setPendingError("");
          }
          if (
            [
              "ADJUSTMENT_ALREADY_REVIEWED",
              "ADJUSTMENT_CHANGED",
              "ADJUSTMENT_NOT_FOUND",
              "ADJUSTMENT_STOCK_CHANGED",
              "ADJUSTMENT_PENDING",
              "ADJUSTMENT_UNIT_CHANGED",
              "ADJUSTMENT_LOCATION_INACTIVE",
            ].includes(error.code) &&
            alive.current
          )
            await refreshRequests();
        } else {
          const unresolved = { ...pending, uncertain: true };
          pendingRef.current = unresolved;
          try {
            sessionStorage.setItem(
              adjustmentPendingKey(user),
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
    if (pending && !sameAdjustmentOperation(pending, proposed))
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
  async function getStockSnapshot(materialCode, { signal } = {}) {
    if (user?.role !== "STORE_MANAGER")
      throw new Error("A Store Manager account is required.");
    const result = await api(
      `/stock-adjustments/snapshot/${encodeURIComponent(materialCode)}`,
      { signal },
    );
    return {
      ...result.snapshot,
      movementSignature: `db:${result.snapshot.version}`,
    };
  }
  function getAdjustmentReview(request) {
    if (user?.role !== "ADMIN")
      return {
        canApprove: false,
        currentQuantity: null,
        blockReason: "Administrator access is required.",
      };
    if (loadError || requestsLoading)
      return {
        canApprove: false,
        currentQuantity: request.review?.currentQuantity ?? null,
        blockReason: loadError || "Refreshing current stock checks…",
      };
    return (
      request.review ?? {
        canApprove: false,
        currentQuantity: null,
        blockReason: "Refresh to load the approval checks.",
      }
    );
  }
  async function submitAdjustmentRequest(form) {
    if (user?.role !== "STORE_MANAGER")
      throw new Error("Only Store Managers can submit stock adjustments.");
    const body = {
      locationCode: user.assignedLocation,
      materialCode: form.materialCode,
      systemQuantity: Number(form.systemQuantity),
      physicalQuantity: Number(form.physicalQuantity),
      stockVersion: form.stockVersion,
      reason: String(form.reason ?? "").trim(),
    };
    return sendOperation(prepareOperation("SUBMIT", body));
  }
  async function reviewAdjustmentRequest(id, status, reason = "") {
    if (user?.role !== "ADMIN")
      throw new Error("Only administrators can review stock adjustments.");
    const request = requests.find((item) => item.id === id);
    if (!request) throw new Error("Refresh and select a stock adjustment.");
    return sendOperation(
      prepareOperation(
        "REVIEW",
        {
          status,
          version: request.version,
          rejectionReason: status === "REJECTED" ? String(reason).trim() : "",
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
    <StockAdjustmentContext.Provider
      value={{
        adjustmentRequests: requests,
        adjustmentsLoading: requestsLoading,
        storageError: loadError,
        refreshAdjustments: refreshRequests,
        getStockSnapshot,
        getAdjustmentReview,
        submitAdjustmentRequest,
        reviewAdjustmentRequest,
        operationSaving,
        pendingOperation,
        pendingError,
        retryPendingOperation,
      }}
    >
      {children}
    </StockAdjustmentContext.Provider>
  );
}
export function useStockAdjustments() {
  const context = useContext(StockAdjustmentContext);
  if (!context)
    throw new Error(
      "useStockAdjustments must be used inside StockAdjustmentProvider",
    );
  return context;
}
