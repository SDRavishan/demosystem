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
  transferPendingKey,
  readTransferPending,
  persistTransferPending,
  sameTransferOperation,
  transferRejectionIsFinal,
  isConfirmedTransferResult,
} from "../services/transfer-state";

const StockTransferContext = createContext(null);
export function StockTransferProvider({ children }) {
  const { loggedUser } = useUsers();
  const scope = loggedUser
    ? `${loggedUser.id}:${loggedUser.role}:${loggedUser.role === "ADMIN" ? "ALL" : (loggedUser.assignedLocation ?? "")}`
    : "signed-out";
  return (
    <TransferSession key={scope} user={loggedUser}>
      {children}
    </TransferSession>
  );
}
function TransferSession({ user, children }) {
  const { notifyStockChanged } = useWarehouseStock();
  const [transfers, setTransfers] = useState([]),
    [transfersLoading, setLoading] = useState(
      Boolean(user && user.role !== "PRODUCTION_MANAGER"),
    ),
    [loadError, setLoadError] = useState("");
  const [operationSaving, setSaving] = useState(false);
  const [recovered] = useState(() => {
    if (user?.role !== "STORE_MANAGER") return { operation: null, error: "" };
    try {
      return {
        operation: readTransferPending(sessionStorage, user),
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
  const refreshTransfers = useCallback(async () => {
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
          `/stock-transfers?limit=250${beforeId ? `&beforeId=${beforeId}` : ""}`,
          { signal: controller.signal },
        );
        collected.push(...result.transfers);
        const next = result.hasMore ? result.nextBeforeId : null;
        if (next && beforeId && next >= beforeId)
          throw new Error("Invalid transfer pagination. Refresh the list.");
        beforeId = next;
      } while (beforeId);
      if (alive.current && requestNumber === serial.current) {
        setTransfers(collected);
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
    const startup = setTimeout(refreshTransfers, 0);
    const refresh = () => {
      if (!savingRef.current && document.visibilityState !== "hidden")
        refreshTransfers();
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
        "sumithra-stock-transfers-changed",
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
  }, [refreshTransfers]);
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
        durable = persistTransferPending(sessionStorage, user, pending);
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
        pending.kind === "SEND"
          ? "/stock-transfers"
          : `/stock-transfers/${encodeURIComponent(pending.targetId)}/${pending.kind === "RECEIVE" ? "receive" : "issue"}`;
      const result = await api(path, {
        method: pending.kind === "SEND" ? "POST" : "PUT",
        body: pending.body,
        signal: controller.signal,
      });
      if (!isConfirmedTransferResult(pending, result))
        throw new Error(
          "Unexpected server response. Retry the saved request to confirm its outcome.",
        );
      confirmed = true;
      pendingRef.current = null;
      try {
        sessionStorage.removeItem(transferPendingKey(user));
      } catch {
        /* A leftover intent can safely replay. */
      }
      if (alive.current) {
        // Invalidate older loads before merging the acknowledged result.
        ++serial.current;
        controllerRef.current?.abort();
        setPending(null);
        setPendingError("");
        setTransfers((previous) => [
          result.transfer,
          ...previous.filter((item) => item.id !== result.transfer.id),
        ]);
        channel.current?.postMessage("changed");
        window.dispatchEvent(new Event("inventory:stock-transfers-changed"));
        // The DB acknowledgement settles the operation. Refresh in the background
        // so a later read outage cannot leave the confirmed save stuck on Saving.
        if (pending.kind !== "ISSUE")
          void notifyStockChanged().catch(() => {
            if (alive.current)
              setLoadError(
                "Transfer saved, but stock refresh failed. Refresh the page to reload current figures.",
              );
          });
        void refreshTransfers();
      }
      return result.transfer;
    } catch (error) {
      if (!confirmed) {
        if (transferRejectionIsFinal(error, pending)) {
          pendingRef.current = null;
          try {
            sessionStorage.removeItem(transferPendingKey(user));
          } catch {
            /* Same-key replay remains safe. */
          }
          if (alive.current) {
            setPending(null);
            setPendingError("");
          }
          if (alive.current) void refreshTransfers();
        } else {
          const unresolved = { ...pending, uncertain: true };
          pendingRef.current = unresolved;
          try {
            sessionStorage.setItem(
              transferPendingKey(user),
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
    if (pending && !sameTransferOperation(pending, proposed))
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
      `/stock-transfers/snapshot/${encodeURIComponent(materialCode)}`,
      { signal },
    );
    return {
      ...result.snapshot,
      movementSignature: `db:${result.snapshot.version}`,
    };
  }
  async function sendStockTransfer(form) {
    if (user?.role !== "STORE_MANAGER")
      throw new Error("Only Store Managers can send stock transfers.");
    return sendOperation(
      prepareOperation("SEND", {
        fromLocationCode: user.assignedLocation,
        toLocationCode: form.toLocationCode,
        materialCode: form.materialCode,
        quantity: Number(form.quantity),
        availableQuantity: Number(form.availableQuantity),
        stockVersion: form.stockVersion,
        reason: String(form.reason ?? "").trim(),
      }),
    );
  }
  function incomingOperation(kind, id, detail) {
    if (user?.role !== "STORE_MANAGER")
      throw new Error("A Store Manager account is required.");
    const transfer = transfers.find((item) => item.id === id);
    if (!transfer || transfer.toLocationCode !== user.assignedLocation)
      throw new Error(
        "Refresh and select an incoming transfer at your location.",
      );
    return sendOperation(
      prepareOperation(
        kind,
        {
          locationCode: user.assignedLocation,
          version: transfer.version,
          ...(kind === "RECEIVE"
            ? { confirmFullQuantity: detail === true }
            : { issueReason: String(detail ?? "").trim() }),
        },
        id,
      ),
    );
  }
  const confirmStockTransfer = (id, checked) =>
    incomingOperation("RECEIVE", id, checked);
  const reportStockTransferIssue = (id, reason) =>
    incomingOperation("ISSUE", id, reason);
  async function retryPendingOperation() {
    if (!pendingRef.current)
      throw new Error("No saved operation is available.");
    return sendOperation(pendingRef.current);
  }
  return (
    <StockTransferContext.Provider
      value={{
        stockTransfers: transfers,
        transfersLoading: transfersLoading,
        storageError: loadError,
        refreshTransfers: refreshTransfers,
        getStockSnapshot,
        sendStockTransfer,
        confirmStockTransfer,
        reportStockTransferIssue,
        operationSaving,
        pendingOperation,
        pendingError,
        retryPendingOperation,
      }}
    >
      {children}
    </StockTransferContext.Provider>
  );
}
export function useStockTransfers() {
  const context = useContext(StockTransferContext);
  if (!context)
    throw new Error(
      "useStockTransfers must be used inside StockTransferProvider",
    );
  return context;
}