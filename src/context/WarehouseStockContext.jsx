import {
  createContext,
  useContext,
  useEffect,
  useState,
} from "react";

import { useUsers } from "./UserContext";
import { useInventory } from "./InventoryContext";

const WarehouseStockContext = createContext(null);

const LEDGER_KEY =
  "sumithra_inventory_ledger_v2";

const OLD_ADJUSTMENTS_KEY =
  "sumithra_stock_adjustments_v1";

const demoStock = [
  {
    locationCode: "LOC-001",
    materialCode: "M001",
    materialName: "Cotton Fabric",
    quantity: 450,
    unit: "meters",
    minimumStockLevel: 100,
  },
  {
    locationCode: "LOC-001",
    materialCode: "M002",
    materialName: "Black Thread",
    quantity: 200,
    unit: "rolls",
    minimumStockLevel: 50,
  },
  {
    locationCode: "LOC-001",
    materialCode: "M003",
    materialName: "Button Type A",
    quantity: 500,
    unit: "pcs",
    minimumStockLevel: 100,
  },
  {
    locationCode: "LOC-002",
    materialCode: "M001",
    materialName: "Cotton Fabric",
    quantity: 300,
    unit: "meters",
    minimumStockLevel: 100,
  },
  {
    locationCode: "LOC-003",
    materialCode: "M002",
    materialName: "Black Thread",
    quantity: 100,
    unit: "rolls",
    minimumStockLevel: 50,
  },
  {
    locationCode: "LOC-004",
    materialCode: "M003",
    materialName: "Button Type A",
    quantity: 250,
    unit: "pcs",
    minimumStockLevel: 100,
  },
];

function todayString(date = new Date()) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

function validDate(value) {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value)
  ) {
    return false;
  }

  const [year, month, day] = value
    .split("-")
    .map(Number);

  const date = new Date(0);
  date.setFullYear(year, month - 1, day);

  return (
    date.getFullYear() === year &&
    date.getMonth() === month - 1 &&
    date.getDate() === day
  );
}

function nextId(items, prefix) {
  const pattern = new RegExp(
    `^${prefix}-?(\\d+)$`
  );

  const maximum = items.reduce((max, item) => {
    const match = pattern.exec(String(item.id));

    return match
      ? Math.max(max, Number(match[1]))
      : max;
  }, 0);

  return `${prefix}-${String(
    maximum + 1
  ).padStart(6, "0")}`;
}

function readArray(key, fallback) {
  const raw = localStorage.getItem(key);

  if (raw === null) return fallback;

  const value = JSON.parse(raw);

  if (!Array.isArray(value)) {
    throw new Error(`Invalid saved data: ${key}`);
  }

  return value;
}

function readLedger() {
  const raw = localStorage.getItem(LEDGER_KEY);

  const data =
    raw === null
      ? {
          stock: readArray(
            "sumithra_warehouse_stock_v1",
            demoStock
          ),
          transactions: readArray(
            "sumithra_transactions_v1",
            []
          ),
        }
      : JSON.parse(raw);

  if (
    !data ||
    !Array.isArray(data.stock) ||
    !Array.isArray(data.transactions)
  ) {
    throw new Error(
      "Saved stock ledger is invalid."
    );
  }

  const adjustments =
    data.adjustments === undefined
      ? readArray(OLD_ADJUSTMENTS_KEY, [])
      : data.adjustments;

  if (
    !Array.isArray(adjustments) ||
    adjustments.some(
      (request) =>
        !request ||
        typeof request.id !== "string" ||
        typeof request.createdAt !== "string" ||
        ![
          "PENDING",
          "APPROVED",
          "REJECTED",
        ].includes(request.status)
    )
  ) {
    throw new Error(
      "Saved adjustment requests are invalid."
    );
  }

  const transfers = data.transfers ?? [];

  if (
    !Array.isArray(transfers) ||
    transfers.some(
      (transfer) =>
        !transfer ||
        typeof transfer.id !== "string" ||
        ![
          "IN_TRANSIT",
          "RECEIVED",
          "ISSUE_REPORTED",
        ].includes(transfer.status)
    )
  ) {
    throw new Error(
      "Saved stock transfers are invalid."
    );
  }

  return {
    ...data,
    adjustments,
    transfers,
  };
}

function positiveQuantity(value) {
  const quantity = Number(value);

  if (
    !Number.isFinite(quantity) ||
    quantity <= 0
  ) {
    throw new Error(
      "Quantity must be greater than zero."
    );
  }

  return quantity;
}

function movementSignature(
  ledger,
  locationCode,
  materialCode
) {
  return JSON.stringify(
    ledger.transactions
      .filter(
        (item) =>
          item.locationCode === locationCode &&
          item.materialCode === materialCode
      )
      .map((item) => [
        item.id,
        item.type,
        item.quantity,
        item.createdAt,
        item.adjustmentDirection,
      ])
      .sort((a, b) =>
        String(a[0]).localeCompare(String(b[0]))
      )
  );
}

function makeSnapshot(
  ledger,
  locationCode,
  materialCode,
  materials,
  locations
) {
  if (
    !locations.some(
      (location) =>
        location.code === locationCode
    )
  ) {
    throw new Error(
      "Storage location no longer exists."
    );
  }

  const stock = ledger.stock.find(
    (item) =>
      item.locationCode === locationCode &&
      item.materialCode === materialCode
  );

  const material = materials.find(
    (item) =>
      String(
        item.code ?? item.materialCode ?? ""
      ) === materialCode
  );

  if (
    !stock ||
    !material ||
    material.isActive === false ||
    ["inactive", "disabled"].includes(
      String(material.status ?? "").toLowerCase()
    )
  ) {
    throw new Error(
      "An active material and stock record are required at this location."
    );
  }

  const quantity = Number(stock.quantity);

  const minimumStockLevel = Number(
    material.minimumStockLevel ??
      material.minStockLevel ??
      material.minimumStock ??
      stock.minimumStockLevel ??
      0
  );

  const unit = String(
    material.unit ?? stock.unit ?? ""
  );

  const materialName = String(
    material.name ??
      material.materialName ??
      stock.materialName ??
      ""
  );

  if (
    !Number.isFinite(quantity) ||
    quantity < 0 ||
    !Number.isFinite(minimumStockLevel) ||
    minimumStockLevel < 0 ||
    !unit ||
    !materialName
  ) {
    throw new Error(
      "Material or current stock data is invalid."
    );
  }

  return {
    locationCode,
    materialCode,
    materialName,
    unit,
    quantity,
    minimumStockLevel,
    movementSignature: movementSignature(
      ledger,
      locationCode,
      materialCode
    ),
  };
}

// STOCK ADJUSTMENTS

function checkAdjustment(
  ledger,
  request,
  materials,
  locations
) {
  const stock = ledger.stock.find(
    (item) =>
      item.locationCode === request.locationCode &&
      item.materialCode === request.materialCode
  );

  const currentQuantity = stock
    ? Number(stock.quantity)
    : null;

  try {
    if (request.status !== "PENDING") {
      throw new Error(
        "This request has already been reviewed."
      );
    }

    if (
      ledger.transactions.some(
        (item) =>
          item.type === "ADJUSTMENT" &&
          item.referenceRequestId === request.id
      )
    ) {
      throw new Error(
        "An adjustment transaction already exists for this request."
      );
    }

    const snapshot = makeSnapshot(
      ledger,
      request.locationCode,
      request.materialCode,
      materials,
      locations
    );

    if (
      !Number.isFinite(request.physicalQuantity) ||
      request.physicalQuantity < 0 ||
      !Number.isFinite(request.systemQuantity) ||
      request.physicalQuantity ===
        request.systemQuantity
    ) {
      throw new Error(
        "The saved adjustment quantities are invalid."
      );
    }

    if (
      snapshot.quantity !==
        request.systemQuantity ||
      snapshot.movementSignature !==
        request.movementSignature
    ) {
      throw new Error(
        "Stock changed after submission. Reject this request and ask the Store Manager to recount and submit a new request."
      );
    }

    if (snapshot.unit !== request.unit) {
      throw new Error(
        "The material unit changed. A new count and request are required."
      );
    }

    return {
      canApprove: true,
      currentQuantity,
      snapshot,
      blockReason: "",
    };
  } catch (error) {
    return {
      canApprove: false,
      currentQuantity,
      blockReason: error.message,
    };
  }
}

function buildAdjustment(
  ledger,
  form,
  user,
  materials,
  locations
) {
  if (
    user?.role !== "STORE_MANAGER" ||
    !user.id
  ) {
    throw new Error(
      "Only Store Managers can submit stock adjustments."
    );
  }

  const snapshot = makeSnapshot(
    ledger,
    user.assignedLocation,
    form.materialCode,
    materials,
    locations
  );

  if (
    snapshot.quantity !== form.systemQuantity ||
    snapshot.movementSignature !==
      form.movementSignature
  ) {
    throw new Error(
      "Stock changed while the form was open. Select the material again and recheck the count."
    );
  }

  const physicalQuantity = Number(
    form.physicalQuantity
  );

  if (
    !String(form.physicalQuantity ?? "").trim() ||
    !Number.isFinite(physicalQuantity) ||
    physicalQuantity < 0
  ) {
    throw new Error(
      "Physical quantity must be zero or greater."
    );
  }

  const difference =
    physicalQuantity - snapshot.quantity;

  if (difference === 0) {
    throw new Error(
      "The quantities match. No adjustment is needed."
    );
  }

  const reason = String(form.reason ?? "").trim();

  if (!reason || reason.length > 500) {
    throw new Error(
      "A reason between 1 and 500 characters is required."
    );
  }

  if (
    ledger.adjustments.some(
      (request) =>
        request.locationCode ===
          user.assignedLocation &&
        request.materialCode ===
          form.materialCode &&
        request.status === "PENDING"
    )
  ) {
    throw new Error(
      "A pending adjustment already exists for this material at your location."
    );
  }

  const now = new Date();

  return {
    id: nextId(ledger.adjustments, "ADJ"),
    requestedBy: user.id,
    requestedByName: user.fullName,
    locationCode: user.assignedLocation,
    materialCode: snapshot.materialCode,
    materialName: snapshot.materialName,
    unit: snapshot.unit,
    systemQuantity: snapshot.quantity,
    physicalQuantity,
    difference,
    direction:
      difference > 0 ? "INCREASE" : "DECREASE",
    movementSignature: snapshot.movementSignature,
    reason,
    status: "PENDING",
    submittedDate: todayString(now),
    createdAt: now.toISOString(),
    reviewedBy: null,
    reviewedByName: null,
    reviewedAt: null,
    rejectionReason: "",
    appliedTransactionId: null,
  };
}

function decideAdjustment(
  ledger,
  requestId,
  decision,
  rejectionReason,
  user,
  materials,
  locations
) {
  if (user?.role !== "ADMIN" || !user.id) {
    throw new Error(
      "Only administrators can review adjustments."
    );
  }

  if (
    !["APPROVED", "REJECTED"].includes(decision)
  ) {
    throw new Error("Invalid decision.");
  }

  const request = ledger.adjustments.find(
    (item) => item.id === requestId
  );

  if (!request) {
    throw new Error(
      "Adjustment request not found."
    );
  }

  if (request.status !== "PENDING") {
    throw new Error(
      "This request has already been reviewed."
    );
  }

  const reason = String(
    rejectionReason ?? ""
  ).trim();

  if (
    decision === "REJECTED" &&
    (!reason || reason.length > 500)
  ) {
    throw new Error(
      "Enter a rejection reason between 1 and 500 characters."
    );
  }

  const now = new Date();

  let stock = ledger.stock;
  let transactions = ledger.transactions;
  let transaction = null;

  if (decision === "APPROVED") {
    const review = checkAdjustment(
      ledger,
      request,
      materials,
      locations
    );

    if (!review.canApprove) {
      throw new Error(review.blockReason);
    }

    const difference =
      request.physicalQuantity -
      request.systemQuantity;

    transaction = {
      id: nextId(transactions, "TXN"),
      date: todayString(now),
      type: "ADJUSTMENT",
      materialCode: request.materialCode,
      materialName: review.snapshot.materialName,
      locationCode: request.locationCode,
      quantity: Math.abs(difference),
      unit: request.unit,
      performedBy: user.id,
      notes: request.reason,
      referenceRequestId: request.id,
      adjustmentDirection:
        difference > 0 ? "INCREASE" : "DECREASE",
      previousQuantity: request.systemQuantity,
      newQuantity: request.physicalQuantity,
      createdAt: now.toISOString(),
    };

    stock = stock.map((item) =>
      item.locationCode === request.locationCode &&
      item.materialCode === request.materialCode
        ? {
            ...item,
            quantity: request.physicalQuantity,
            unit: request.unit,
            materialName:
              review.snapshot.materialName,
            minimumStockLevel:
              review.snapshot.minimumStockLevel,
          }
        : item
    );

    transactions = [
      transaction,
      ...transactions,
    ];
  }

  const updatedRequest = {
    ...request,
    status: decision,
    reviewedBy: user.id,
    reviewedByName: user.fullName,
    reviewedAt: now.toISOString(),
    rejectionReason:
      decision === "REJECTED" ? reason : "",
    appliedTransactionId:
      transaction?.id ?? null,
  };

  return {
    ledger: {
      ...ledger,
      stock,
      transactions,
      adjustments: ledger.adjustments.map(
        (item) =>
          item.id === requestId
            ? updatedRequest
            : item
      ),
    },
    request: updatedRequest,
    transaction,
  };
}

// STOCK TRANSFERS

function requireStore(user, locations) {
  if (
    user?.role !== "STORE_MANAGER" ||
    !user.id ||
    !locations.some(
      (location) =>
        location.code === user.assignedLocation
    )
  ) {
    throw new Error(
      "A Store Manager account with a valid assigned location is required."
    );
  }
}

function sendTransfer(
  ledger,
  form,
  user,
  materials,
  locations
) {
  requireStore(user, locations);

  const fromLocationCode =
    user.assignedLocation;

  const toLocationCode = String(
    form.toLocationCode ?? ""
  );

  if (
    toLocationCode === fromLocationCode ||
    !locations.some(
      (location) =>
        location.code === toLocationCode
    )
  ) {
    throw new Error(
      "Select a different valid destination location."
    );
  }

  const snapshot = makeSnapshot(
    ledger,
    fromLocationCode,
    form.materialCode,
    materials,
    locations
  );

  const quantity = positiveQuantity(
    form.quantity
  );

  if (quantity > snapshot.quantity) {
    throw new Error(
      `Insufficient stock. Available: ${snapshot.quantity} ${snapshot.unit}.`
    );
  }

  const reason = String(form.reason ?? "").trim();

  if (!reason || reason.length > 500) {
    throw new Error(
      "Enter a transfer reason between 1 and 500 characters."
    );
  }

  const now = new Date();

  const transfer = {
    id: nextId(ledger.transfers, "TRF"),
    fromLocationCode,
    toLocationCode,
    fromLocationName: locations.find(
      (location) =>
        location.code === fromLocationCode
    ).name,
    toLocationName: locations.find(
      (location) =>
        location.code === toLocationCode
    ).name,
    materialCode: snapshot.materialCode,
    materialName: snapshot.materialName,
    quantity,
    unit: snapshot.unit,
    reason,
    status: "IN_TRANSIT",
    sentBy: user.id,
    sentByName: user.fullName,
    sentDate: todayString(now),
    sentAt: now.toISOString(),
    receivedBy: null,
    receivedByName: null,
    receivedAt: null,
    issueReason: "",
    issueReportedBy: null,
    issueReportedByName: null,
    issueReportedAt: null,
    issueResolvedAt: null,
  };

  const transaction = {
    id: nextId(ledger.transactions, "TXN"),
    date: todayString(now),
    type: "TRANSFER_OUT",
    materialCode: snapshot.materialCode,
    materialName: snapshot.materialName,
    locationCode: fromLocationCode,
    quantity,
    unit: snapshot.unit,
    performedBy: user.id,
    notes: reason,
    referenceTransferId: transfer.id,
    referenceRequestId: null,
    adjustmentDirection: null,
    previousQuantity: snapshot.quantity,
    newQuantity: snapshot.quantity - quantity,
    createdAt: now.toISOString(),
  };

  transfer.outTransactionId = transaction.id;
  transfer.inTransactionId = null;

  return {
    ledger: {
      ...ledger,
      stock: ledger.stock.map((stock) =>
        stock.locationCode === fromLocationCode &&
        stock.materialCode === snapshot.materialCode
          ? {
              ...stock,
              quantity:
                snapshot.quantity - quantity,
              unit: snapshot.unit,
              minimumStockLevel:
                snapshot.minimumStockLevel,
            }
          : stock
      ),
      transfers: [
        transfer,
        ...ledger.transfers,
      ],
      transactions: [
        transaction,
        ...ledger.transactions,
      ],
    },
    transfer,
  };
}

function requireIncoming(
  ledger,
  id,
  user,
  locations
) {
  requireStore(user, locations);

  const transfer = ledger.transfers.find(
    (item) => item.id === id
  );

  if (
    !transfer ||
    transfer.toLocationCode !==
      user.assignedLocation
  ) {
    throw new Error(
      "Only the destination Store Manager can receive or report this transfer."
    );
  }

  if (transfer.status === "RECEIVED") {
    throw new Error(
      "This transfer has already been received."
    );
  }

  if (
    !["IN_TRANSIT", "ISSUE_REPORTED"].includes(
      transfer.status
    )
  ) {
    throw new Error(
      "This transfer is not awaiting receipt."
    );
  }

  return transfer;
}

function receiveTransfer(
  ledger,
  id,
  checked,
  user,
  materials,
  locations
) {
  const transfer = requireIncoming(
    ledger,
    id,
    user,
    locations
  );

  if (checked !== true) {
    throw new Error(
      "Confirm that the full material quantity has arrived and been checked."
    );
  }

  if (
    ledger.transactions.some(
      (transaction) =>
        transaction.type === "TRANSFER_IN" &&
        transaction.referenceTransferId === id
    )
  ) {
    throw new Error(
      "This transfer has already been added to stock."
    );
  }

  const quantity = positiveQuantity(
    transfer.quantity
  );

  const material = materials.find(
    (item) =>
      String(
        item.code ?? item.materialCode ?? ""
      ) === transfer.materialCode
  );

  if (
    !material ||
    material.unit !== transfer.unit
  ) {
    throw new Error(
      "The material or its unit changed. Resolve this issue before confirming receipt."
    );
  }

  const existing = ledger.stock.find(
    (stock) =>
      stock.locationCode ===
        transfer.toLocationCode &&
      stock.materialCode ===
        transfer.materialCode
  );

  const previousQuantity = Number(
    existing?.quantity ?? 0
  );

  const minimum = Number(
    material.minimumStockLevel ??
      material.minStockLevel ??
      material.minimumStock ??
      existing?.minimumStockLevel ??
      0
  );

  const newQuantity =
    previousQuantity + quantity;

  if (
    !Number.isFinite(previousQuantity) ||
    previousQuantity < 0 ||
    !Number.isFinite(newQuantity) ||
    !Number.isFinite(minimum) ||
    minimum < 0
  ) {
    throw new Error(
      "Destination stock data is invalid."
    );
  }

  const now = new Date();

  const transaction = {
    id: nextId(ledger.transactions, "TXN"),
    date: todayString(now),
    type: "TRANSFER_IN",
    materialCode: transfer.materialCode,
    materialName: transfer.materialName,
    locationCode: transfer.toLocationCode,
    quantity,
    unit: transfer.unit,
    performedBy: user.id,
    notes: `Received ${transfer.id}`,
    referenceTransferId: id,
    referenceRequestId: null,
    adjustmentDirection: null,
    previousQuantity,
    newQuantity,
    createdAt: now.toISOString(),
  };

  const received = {
    ...transfer,
    status: "RECEIVED",
    receivedBy: user.id,
    receivedByName: user.fullName,
    receivedAt: now.toISOString(),
    inTransactionId: transaction.id,
    issueResolvedAt:
      transfer.status === "ISSUE_REPORTED"
        ? now.toISOString()
        : null,
  };

  const stockRecord = {
    ...existing,
    locationCode: transfer.toLocationCode,
    materialCode: transfer.materialCode,
    materialName: transfer.materialName,
    quantity: newQuantity,
    unit: transfer.unit,
    minimumStockLevel: minimum,
  };

  return {
    ledger: {
      ...ledger,
      stock: existing
        ? ledger.stock.map((stock) =>
            stock === existing
              ? stockRecord
              : stock
          )
        : [...ledger.stock, stockRecord],
      transfers: ledger.transfers.map(
        (item) =>
          item.id === id ? received : item
      ),
      transactions: [
        transaction,
        ...ledger.transactions,
      ],
    },
    transfer: received,
  };
}

function reportTransferIssue(
  ledger,
  id,
  reason,
  user,
  locations
) {
  const transfer = requireIncoming(
    ledger,
    id,
    user,
    locations
  );

  if (
    transfer.status === "ISSUE_REPORTED"
  ) {
    throw new Error(
      "An issue has already been reported for this transfer."
    );
  }

  const issueReason = String(
    reason ?? ""
  ).trim();

  if (
    !issueReason ||
    issueReason.length > 500
  ) {
    throw new Error(
      "Enter issue details between 1 and 500 characters."
    );
  }

  const reported = {
    ...transfer,
    status: "ISSUE_REPORTED",
    issueReason,
    issueReportedBy: user.id,
    issueReportedByName: user.fullName,
    issueReportedAt:
      new Date().toISOString(),
  };

  return {
    ledger: {
      ...ledger,
      transfers: ledger.transfers.map(
        (item) =>
          item.id === id ? reported : item
      ),
    },
    transfer: reported,
  };
}

// PROVIDER

export function WarehouseStockProvider({
  children,
}) {
  const { loggedUser } = useUsers();
  const { materials, locations } = useInventory();

  const [initial] = useState(() => {
    try {
      return {
        ledger: readLedger(),
        error: "",
      };
    } catch {
      return {
        ledger: {
          stock: [],
          transactions: [],
          adjustments: [],
          transfers: [],
        },
        error:
          "Saved stock data could not be loaded. Check browser storage and reload. Existing data has not been changed.",
      };
    }
  });

  const [ledger, setLedger] = useState(
    initial.ledger
  );

  const [storageError, setStorageError] =
    useState(initial.error);

  useEffect(() => {
    const sync = (event) => {
      if (
        ![
          LEDGER_KEY,
          OLD_ADJUSTMENTS_KEY,
          null,
        ].includes(event.key)
      ) {
        return;
      }

      try {
        setLedger(readLedger());
        setStorageError("");
      } catch {
        setStorageError(
          "Saved stock data could not be loaded. Check browser storage and reload."
        );
      }
    };

    window.addEventListener("storage", sync);

    return () => {
      window.removeEventListener(
        "storage",
        sync
      );
    };
  }, []);

  const commit = (operation) => {
    if (storageError) {
      throw new Error(storageError);
    }

    const result = operation(readLedger());

    try {
      localStorage.setItem(
        LEDGER_KEY,
        JSON.stringify(result.ledger)
      );
    } catch {
      throw new Error(
        "Could not save inventory data. No changes were applied."
      );
    }

    setLedger(result.ledger);

    return result;
  };

  const getStockSnapshot = (materialCode) => {
    if (storageError) {
      throw new Error(storageError);
    }

    if (
      loggedUser?.role !== "STORE_MANAGER" ||
      !loggedUser.id
    ) {
      throw new Error(
        "A Store Manager account is required."
      );
    }

    return makeSnapshot(
      readLedger(),
      loggedUser.assignedLocation,
      materialCode,
      materials ?? [],
      locations ?? []
    );
  };

  const submitAdjustmentRequest = (form) =>
    commit((latest) => {
      const request = buildAdjustment(
        latest,
        form,
        loggedUser,
        materials ?? [],
        locations ?? []
      );

      return {
        ledger: {
          ...latest,
          adjustments: [
            request,
            ...latest.adjustments,
          ],
        },
        request,
      };
    }).request;

  const getAdjustmentReview = (request) => {
    if (loggedUser?.role !== "ADMIN") {
      return {
        canApprove: false,
        currentQuantity: null,
        blockReason:
          "Administrator access required.",
      };
    }

    if (storageError) {
      return {
        canApprove: false,
        currentQuantity: null,
        blockReason: storageError,
      };
    }

    return checkAdjustment(
      ledger,
      request,
      materials ?? [],
      locations ?? []
    );
  };

  const reviewAdjustmentRequest = (
    id,
    decision,
    reason = ""
  ) =>
    commit((latest) =>
      decideAdjustment(
        latest,
        id,
        decision,
        reason,
        loggedUser,
        materials ?? [],
        locations ?? []
      )
    ).request;

  const sendStockTransfer = (form) =>
    commit((latest) =>
      sendTransfer(
        latest,
        form,
        loggedUser,
        materials ?? [],
        locations ?? []
      )
    ).transfer;

  const confirmStockTransfer = (
    id,
    checked
  ) =>
    commit((latest) =>
      receiveTransfer(
        latest,
        id,
        checked,
        loggedUser,
        materials ?? [],
        locations ?? []
      )
    ).transfer;

  const reportStockTransferIssue = (
    id,
    reason
  ) =>
    commit((latest) =>
      reportTransferIssue(
        latest,
        id,
        reason,
        loggedUser,
        locations ?? []
      )
    ).transfer;

  // NORMAL STOCK IN / STOCK OUT
  const recordStockTransaction = (data) =>
    commit((latest) => {
      if (
        !["STOCK_IN", "STOCK_OUT"].includes(
          data.type
        )
      ) {
        throw new Error(
          "Invalid transaction type."
        );
      }

      if (
        loggedUser?.role !== "STORE_MANAGER" ||
        loggedUser.assignedLocation !==
          data.locationCode ||
        loggedUser.id !== data.performedBy
      ) {
        throw new Error(
          "Stock transactions are restricted to your assigned location."
        );
      }

      if (
        !(locations ?? []).some(
          (item) =>
            item.code === data.locationCode
        )
      ) {
        throw new Error(
          "Invalid storage location."
        );
      }

      const material = data.material;

      if (
        !material?.code ||
        !material.name ||
        !material.unit
      ) {
        throw new Error(
          "Invalid material information."
        );
      }

      const quantity = positiveQuantity(
        data.quantity
      );

      if (
        !validDate(data.date) ||
        data.date > todayString()
      ) {
        throw new Error(
          "Please select a valid transaction date."
        );
      }

      if (
        String(data.notes ?? "").length > 200
      ) {
        throw new Error(
          "Notes cannot exceed 200 characters."
        );
      }

      const existing = latest.stock.find(
        (item) =>
          item.locationCode ===
            data.locationCode &&
          item.materialCode === material.code
      );

      const current = Number(
        existing?.quantity ?? 0
      );

      const minimum = Number(
        material.minimumStockLevel ??
          material.minStockLevel ??
          material.minimumStock ??
          0
      );

      if (
        !Number.isFinite(current) ||
        current < 0 ||
        !Number.isFinite(minimum) ||
        minimum < 0
      ) {
        throw new Error(
          "Invalid stock data."
        );
      }

      if (
        data.type === "STOCK_OUT" &&
        (!existing || quantity > current)
      ) {
        throw new Error(
          `Insufficient Stock! Available: ${current} ${material.unit}.`
        );
      }

      const newQuantity =
        data.type === "STOCK_IN"
          ? current + quantity
          : current - quantity;

      if (!Number.isFinite(newQuantity)) {
        throw new Error(
          "Invalid resulting quantity."
        );
      }

      const updated = {
        ...existing,
        locationCode: data.locationCode,
        materialCode: material.code,
        materialName: material.name,
        quantity: newQuantity,
        unit: material.unit,
        minimumStockLevel: minimum,
      };

      const transaction = {
        id: nextId(
          latest.transactions,
          "TXN"
        ),
        date: data.date,
        type: data.type,
        materialCode: material.code,
        materialName: material.name,
        locationCode: data.locationCode,
        quantity,
        unit: material.unit,
        performedBy: loggedUser.id,
        notes: String(
          data.notes ?? ""
        ).trim(),
        referenceRequestId: null,
        adjustmentDirection: null,
        previousQuantity: current,
        newQuantity,
        createdAt:
          new Date().toISOString(),
      };

      return {
        ledger: {
          ...latest,
          stock: existing
            ? latest.stock.map((item) =>
                item === existing
                  ? updated
                  : item
              )
            : [...latest.stock, updated],
          transactions: [
            transaction,
            ...latest.transactions,
          ],
        },
        transaction,
        previousQuantity: current,
        newQuantity,
      };
    });

  // Compatibility method: history only.
  const addTransaction = (data) =>
    commit((latest) => {
      const quantity = positiveQuantity(
        data.quantity
      );

      if (
        ![
          "STOCK_IN",
          "STOCK_OUT",
          "ADJUSTMENT",
        ].includes(data.type) ||
        !data.materialCode ||
        !data.materialName ||
        !data.locationCode ||
        !data.unit
      ) {
        throw new Error(
          "Invalid transaction information."
        );
      }

      if (
        data.type === "ADJUSTMENT" &&
        (
          !data.referenceRequestId ||
          ![
            "INCREASE",
            "DECREASE",
          ].includes(
            data.adjustmentDirection
          ) ||
          latest.transactions.some(
            (item) =>
              item.type === "ADJUSTMENT" &&
              item.referenceRequestId ===
                data.referenceRequestId
          )
        )
      ) {
        throw new Error(
          "Invalid or duplicate adjustment transaction."
        );
      }

      const transaction = {
        ...data,
        id: nextId(
          latest.transactions,
          "TXN"
        ),
        quantity,
        date: data.date || todayString(),
        performedBy:
          data.performedBy ??
          loggedUser?.id ??
          null,
        notes: data.notes ?? "",
        referenceRequestId:
          data.referenceRequestId ?? null,
        adjustmentDirection:
          data.adjustmentDirection ?? null,
        createdAt:
          new Date().toISOString(),
      };

      return {
        ledger: {
          ...latest,
          transactions: [
            transaction,
            ...latest.transactions,
          ],
        },
        transaction,
      };
    }).transaction;

  return (
    <WarehouseStockContext.Provider
      value={{
        warehouseStock: ledger.stock,
        transactions: ledger.transactions,
        adjustmentRequests:
          ledger.adjustments,
        stockTransfers: ledger.transfers,
        storageError,

        getLocationStock: (code) =>
          ledger.stock.filter(
            (item) =>
              item.locationCode === code
          ),

        getMaterialStock: (
          location,
          material
        ) =>
          ledger.stock.find(
            (item) =>
              item.locationCode === location &&
              item.materialCode === material
          ),

        recordStockTransaction,
        addTransaction,
        getStockSnapshot,
        submitAdjustmentRequest,
        getAdjustmentReview,
        reviewAdjustmentRequest,
        sendStockTransfer,
        confirmStockTransfer,
        reportStockTransferIssue,
      }}
    >
      {children}
    </WarehouseStockContext.Provider>
  );
}

export function useWarehouseStock() {
  const context = useContext(
    WarehouseStockContext
  );

  if (!context) {
    throw new Error(
      "useWarehouseStock must be used inside WarehouseStockProvider"
    );
  }

  return context;
}