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
  pendingKey,
  persistBeforeSend,
  readPending,
  sameMovement,
  isDefinitiveRejection,
} from "../services/stock-request-state";

const WarehouseStockContext = createContext(null);
const EMPTY = [];
const LEGACY_MESSAGE =
  "Use StockAdjustmentContext and StockTransferContext for request actions.";
function unavailable() {
  throw new Error(
    "Direct history writes are disabled. Use the stock or request APIs.",
  );
}
function transferUnavailable() {
  throw new Error("Use StockTransferContext for transfer actions.");
}
function adjustmentUnavailable() {
  throw new Error("Use StockAdjustmentContext for adjustment actions.");
}

export function WarehouseStockProvider({ children }) {
  const { loggedUser } = useUsers();
  const scope = loggedUser
    ? `${loggedUser.id}:${loggedUser.role}:${loggedUser.assignedLocation ?? ""}`
    : "signed-out";
  return (
    <StockSession key={scope} user={loggedUser}>
      {children}
    </StockSession>
  );
}
function StockSession({ user, children }) {
  const [warehouseStock, setStock] = useState([]);
  const [transactions, setTransactions] = useState([]);
  const [stockLoading, setStockLoading] = useState(Boolean(user));
  const [historyLoading, setHistoryLoading] = useState(
    Boolean(user && user.role !== "PRODUCTION_MANAGER"),
  );
  const [stockError, setStockError] = useState("");
  const [historyError, setHistoryError] = useState("");
  const [transactionSaving, setTransactionSaving] = useState(false);
  const [recovered] = useState(() => {
    if (user?.role !== "STORE_MANAGER") return { request: null, error: "" };
    try {
      return { request: readPending(sessionStorage, user), error: "" };
    } catch {
      return {
        request: null,
        error:
          "An unresolved stock request could not be read. Contact the administrator before submitting another transaction. Do not clear browser storage.",
      };
    }
  });
  const [pendingTransaction, setPending] = useState(recovered.request);
  const [pendingError, setPendingError] = useState(recovered.error);
  const pendingRef = useRef(recovered.request);
  const savingRef = useRef(false);
  const alive = useRef(true);
  const stockRequest = useRef(0),
    historyRequest = useRef(0);
  const stockAbort = useRef(null),
    historyAbort = useRef(null),
    channel = useRef(null);
  const userId = user?.id;
  const role = user?.role;

  const refreshStock = useCallback(async () => {
    if (!userId) return;
    const serial = ++stockRequest.current;
    stockAbort.current?.abort();
    const controller = new AbortController();
    stockAbort.current = controller;
    setStockLoading(true);
    try {
      const result = await api("/stock", { signal: controller.signal });
      if (alive.current && serial === stockRequest.current) {
        setStock(result.stock);
        setStockError("");
      }
    } catch (error) {
      if (
        alive.current &&
        error.name !== "AbortError" &&
        serial === stockRequest.current
      )
        setStockError(error.message);
    } finally {
      if (alive.current && serial === stockRequest.current)
        setStockLoading(false);
    }
  }, [userId]);
  const refreshTransactions = useCallback(async () => {
    if (!userId || !["ADMIN", "STORE_MANAGER"].includes(role)) return;
    const serial = ++historyRequest.current;
    historyAbort.current?.abort();
    const controller = new AbortController();
    historyAbort.current = controller;
    setHistoryLoading(true);
    try {
      const collected = [];
      let beforeId = null;
      do {
        const result = await api(
          `/transactions?limit=250${beforeId ? `&beforeId=${beforeId}` : ""}`,
          { signal: controller.signal },
        );
        collected.push(...result.transactions);
        const next = result.hasMore ? result.nextBeforeId : null;
        if (next && beforeId && next >= beforeId)
          throw new Error("Invalid transaction pagination. Please refresh.");
        beforeId = next;
      } while (beforeId);
      if (alive.current && serial === historyRequest.current) {
        setTransactions(collected);
        setHistoryError("");
      }
    } catch (error) {
      if (
        alive.current &&
        error.name !== "AbortError" &&
        serial === historyRequest.current
      )
        setHistoryError(error.message);
    } finally {
      if (alive.current && serial === historyRequest.current)
        setHistoryLoading(false);
    }
  }, [userId, role]);
  useEffect(() => {
    alive.current = true;
    // Cancel Strict Mode's first setup before starting network requests.
    const startup = setTimeout(() => {
      refreshStock();
      refreshTransactions();
    }, 0);
    const refresh = () => {
      if (document.visibilityState !== "hidden") {
        refreshStock();
        refreshTransactions();
      }
    };
    window.addEventListener("focus", refresh);
    window.addEventListener("inventory:materials-changed", refresh);
    if (typeof BroadcastChannel !== "undefined") {
      channel.current = new BroadcastChannel("sumithra-stock-changed");
      channel.current.onmessage = refresh;
    }
    const timer = setInterval(refresh, 60000);
    return () => {
      alive.current = false;
      clearInterval(timer);
      clearTimeout(startup);
      stockAbort.current?.abort();
      historyAbort.current?.abort();
      window.removeEventListener("focus", refresh);
      window.removeEventListener("inventory:materials-changed", refresh);
      channel.current?.close();
      channel.current = null;
    };
  }, [refreshStock, refreshTransactions]);

  async function notifyStockChanged() {
    channel.current?.postMessage("changed");
    window.dispatchEvent(new Event("inventory:stock-changed"));
    await Promise.all([refreshStock(), refreshTransactions()]);
  }
  async function sendPending(pending) {
    if (savingRef.current)
      throw new Error("A stock transaction is already being saved.");
    savingRef.current = true;
    setTransactionSaving(true);
    let committed = false;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30000);
    try {
      // Write BEFORE network I/O. A reload can retry exactly this same request ID.
      let durable;
      try {
        durable = persistBeforeSend(sessionStorage, user, pending);
      } catch {
        throw Object.assign(
          new Error(
            "Browser storage is unavailable. This attempt was not sent. Enable session storage and retry.",
          ),
          { status: 400, code: "STORAGE_UNAVAILABLE" },
        );
      }
      pendingRef.current = durable;
      setPending(durable);
      setPendingError("");
      const result = await api("/stock/movements", {
        method: "POST",
        body: pending.body,
        signal: controller.signal,
      });
      committed = true;
      pendingRef.current = null;
      try {
        sessionStorage.removeItem(pendingKey(user));
      } catch {
        // The saved intent may replay after a reload; the server deduplicates it.
      }
      if (alive.current) {
        setPending(null);
        setPendingError("");
        await notifyStockChanged();
      }
      return result;
    } catch (error) {
      if (!committed) {
        if (isDefinitiveRejection(error, pending)) {
          pendingRef.current = null;
          try {
            sessionStorage.removeItem(pendingKey(user));
          } catch {
            /* replay remains safe */
          }
          if (alive.current) setPending(null);
        } else {
          const unresolved = { ...pending, uncertain: true };
          pendingRef.current = unresolved;
          try {
            sessionStorage.setItem(
              pendingKey(user),
              JSON.stringify(unresolved),
            );
          } catch {
            /* keep in memory */
          }
          if (alive.current) {
            setPending(unresolved);
            setPendingError(
              "The save outcome is not confirmed. Retry the same saved request below; do not enter it as a new transaction.",
            );
          }
        }
      }
      if (error.name === "AbortError")
        throw new Error(
          "The save timed out. Its outcome is not confirmed. Retry the same saved request.",
        );
      throw error;
    } finally {
      clearTimeout(timeout);
      savingRef.current = false;
      if (alive.current) setTransactionSaving(false);
    }
  }
  async function recordStockTransaction(data) {
    if (user?.role !== "STORE_MANAGER")
      throw new Error("A Store Manager account is required.");
    if (recovered.error) throw new Error(recovered.error);
    const body = {
      type: data.type,
      materialCode: data.material?.code ?? data.materialCode,
      locationCode: user.assignedLocation,
      quantity: data.quantity,
      date: data.date,
      notes: String(data.notes ?? "").trim(),
    };
    const existing = pendingRef.current;
    if (existing && !sameMovement(existing.body, body))
      throw new Error(
        "Resolve the saved stock request before submitting a different transaction.",
      );
    const pending = existing ?? {
      body: { ...body, requestId: crypto.randomUUID() },
      uncertain: false,
    };
    return sendPending(pending);
  }
  async function retryPendingTransaction() {
    const pending = pendingRef.current;
    if (!pending) throw new Error("No saved stock request is available.");
    return sendPending(pending);
  }
  function getStockSnapshot(materialCode) {
    if (stockError || stockLoading)
      throw new Error(stockError || "Wait for stock to load.");
    const row = warehouseStock.find(
      (item) =>
        item.locationCode === user?.assignedLocation &&
        item.materialCode === materialCode,
    );
    if (!row) throw new Error("No stock record exists at your location.");
    return { ...row, movementSignature: `db:${row.version}` };
  }
  return (
    <WarehouseStockContext.Provider
      value={{
        warehouseStock,
        transactions,
        stockLoading,
        stockError,
        historyLoading,
        historyError,
        refreshStock,
        refreshTransactions,
        notifyStockChanged,
        transactionSaving,
        pendingTransaction,
        pendingError,
        retryPendingTransaction,
        recordStockTransaction,
        getLocationStock: (code) =>
          warehouseStock.filter((item) => item.locationCode === code),
        getMaterialStock: (location, material) =>
          warehouseStock.find(
            (item) =>
              item.locationCode === location && item.materialCode === material,
          ),
        // Compatibility exports fail closed; browser-only writes must not touch DB stock.
        adjustmentRequests: EMPTY,
        stockTransfers: EMPTY,
        storageError: LEGACY_MESSAGE,
        getStockSnapshot,
        addTransaction: unavailable,
        submitAdjustmentRequest: adjustmentUnavailable,
        getAdjustmentReview: () => ({
          canApprove: false,
          currentQuantity: null,
          blockReason: "Use StockAdjustmentContext for adjustment review.",
        }),
        reviewAdjustmentRequest: adjustmentUnavailable,
        sendStockTransfer: transferUnavailable,
        confirmStockTransfer: transferUnavailable,
        reportStockTransferIssue: transferUnavailable,
      }}
    >
      {children}
    </WarehouseStockContext.Provider>
  );
}
export function useWarehouseStock() {
  const context = useContext(WarehouseStockContext);
  if (!context)
    throw new Error(
      "useWarehouseStock must be used inside WarehouseStockProvider",
    );
  return context;
}