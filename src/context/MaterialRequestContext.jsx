import {
  createContext,
  useContext,
  useEffect,
  useState,
} from "react";

import { useUsers } from "./UserContext";
import { useInventory } from "./InventoryContext";

const MaterialRequestContext = createContext(null);

const REQUEST_STORAGE_KEY =
  "sumithra_material_requests_v1";

function localDateString(value = new Date()) {
  const date =
    value instanceof Date ? value : new Date(value);

  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

function isValidDate(value) {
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
  date.setHours(0, 0, 0, 0);

  return (
    date.getFullYear() === year &&
    date.getMonth() === month - 1 &&
    date.getDate() === day
  );
}

function normalizeMaterial(item) {
  return {
    code: String(
      item.code ?? item.materialCode ?? ""
    ),

    name: String(
      item.name ?? item.materialName ?? ""
    ),

    unit: String(item.unit ?? ""),

    active:
      item.isActive !== false &&
      !["inactive", "disabled"].includes(
        String(item.status ?? "").toLowerCase()
      ),
  };
}

function readRequests() {
  const saved = localStorage.getItem(
    REQUEST_STORAGE_KEY
  );

  if (saved === null) {
    return [];
  }

  const parsed = JSON.parse(saved);

  if (
    !Array.isArray(parsed) ||
    parsed.some(
      (item) =>
        !item ||
        typeof item.id !== "string" ||
        typeof item.createdAt !== "string" ||
        ![
          "PENDING",
          "APPROVED",
          "REJECTED",
        ].includes(item.status)
    )
  ) {
    throw new Error(
      "Saved material requests could not be read. Existing data has not been changed."
    );
  }

  return parsed;
}

function nextRequestId(requests) {
  const maximum = requests.reduce(
    (max, request) => {
      const match = /^REQ-(\d+)$/.exec(
        String(request.id)
      );

      return match
        ? Math.max(max, Number(match[1]))
        : max;
    },
    0
  );

  return `REQ-${String(maximum + 1).padStart(6, "0")}`;
}

// Validate and apply a Store Manager decision.
function applyStoreDecision(
  requests,
  user,
  requestId,
  status,
  now = new Date()
) {
  if (
    user?.role !== "STORE_MANAGER" ||
    !user.id ||
    !user.assignedLocation
  ) {
    throw new Error("Access denied.");
  }

  if (!["APPROVED", "REJECTED"].includes(status)) {
    throw new Error("Invalid request status.");
  }

  const target = requests.find(
    (request) => request.id === requestId
  );

  if (!target) {
    throw new Error("Request not found.");
  }

  if (
    target.locationCode !== user.assignedLocation
  ) {
    throw new Error(
      "This request belongs to another storage location."
    );
  }

  if (target.status !== "PENDING") {
    throw new Error(
      "This request has already been reviewed."
    );
  }

  const reviewed = {
    ...target,
    status,
    reviewedBy: user.id,
    reviewedByName: user.fullName,
    reviewedAt: now.toISOString(),
  };

  return {
    requests: requests.map((request) =>
      request.id === requestId
        ? reviewed
        : request
    ),

    request: reviewed,
  };
}

export function MaterialRequestProvider({
  children,
}) {
  const { loggedUser } = useUsers();
  const { materials, locations } = useInventory();

  const [initial] = useState(() => {
    try {
      return {
        requests: readRequests(),
        error: "",
      };
    } catch {
      return {
        requests: [],
        error:
          "Saved requests could not be loaded. Please check browser storage and reload.",
      };
    }
  });

  const [requests, setRequests] = useState(
    initial.requests
  );

  const [loadError, setLoadError] = useState(
    initial.error
  );

  useEffect(() => {
    const syncRequests = (event) => {
      if (
        event.key !== REQUEST_STORAGE_KEY &&
        event.key !== null
      ) {
        return;
      }

      try {
        setRequests(readRequests());
        setLoadError("");
      } catch {
        setLoadError(
          "Saved requests could not be loaded. Please check browser storage and reload."
        );
      }
    };

    window.addEventListener(
      "storage",
      syncRequests
    );

    return () => {
      window.removeEventListener(
        "storage",
        syncRequests
      );
    };
  }, []);

  const saveRequests = (updatedRequests) => {
    try {
      localStorage.setItem(
        REQUEST_STORAGE_KEY,
        JSON.stringify(updatedRequests)
      );
    } catch {
      throw new Error(
        "Could not save requests. Check browser storage and try again."
      );
    }

    setRequests(updatedRequests);
  };

  // PRODUCTION MANAGER: SUBMIT REQUEST
  const submitRequest = (form) => {
    if (loadError) {
      throw new Error(loadError);
    }

    if (
      loggedUser?.role !== "PRODUCTION_MANAGER" ||
      !loggedUser.id
    ) {
      throw new Error(
        "Only Production Managers can submit material requests."
      );
    }

    const assignedLocation =
      loggedUser.assignedLocation;

    const validLocation = (locations ?? []).some(
      (location) =>
        location.code === assignedLocation
    );

    if (!validLocation) {
      throw new Error(
        "No valid storage location is assigned to your account."
      );
    }

    const material = (materials ?? [])
      .map(normalizeMaterial)
      .find(
        (item) =>
          item.code === form.materialCode
      );

    if (
      !material?.active ||
      !material.code ||
      !material.name ||
      !material.unit
    ) {
      throw new Error(
        "Please select a valid material."
      );
    }

    const quantity = Number(form.quantity);

    if (
      !String(form.quantity ?? "").trim() ||
      !Number.isFinite(quantity) ||
      quantity <= 0
    ) {
      throw new Error(
        "Enter a quantity greater than zero."
      );
    }

    const now = new Date();
    const today = localDateString(now);

    if (!isValidDate(form.requiredDate)) {
      throw new Error(
        "Please select a valid required date."
      );
    }

    if (form.requiredDate < today) {
      throw new Error(
        "Required date cannot be in the past."
      );
    }

    const reason = String(
      form.reason ?? ""
    ).trim();

    if (!reason) {
      throw new Error(
        "Please explain why you need this material."
      );
    }

    if (reason.length > 500) {
      throw new Error(
        "Reason cannot exceed 500 characters."
      );
    }

    const savedRequests = readRequests();

    const newRequest = {
      id: nextRequestId(savedRequests),

      requestedBy: loggedUser.id,
      requestedByName: loggedUser.fullName,

      locationCode: assignedLocation,

      materialCode: material.code,
      materialName: material.name,

      quantity,
      unit: material.unit,

      requiredDate: form.requiredDate,
      reason,

      status: "PENDING",

      submittedDate: today,
      createdAt: now.toISOString(),
    };

    saveRequests([
      newRequest,
      ...savedRequests,
    ]);

    return newRequest;
  };

  // STORE MANAGER: APPROVE OR REJECT REQUEST
  const updateRequestStatus = (
    requestId,
    status
  ) => {
    if (loadError) {
      throw new Error(loadError);
    }

    const validLocation = (locations ?? []).some(
      (location) =>
        location.code ===
        loggedUser?.assignedLocation
    );

    if (!validLocation) {
      throw new Error(
        "No valid storage location is assigned to your account."
      );
    }

    // Read current saved data to catch requests
    // that have already been reviewed elsewhere.
    const savedRequests = readRequests();

    const result = applyStoreDecision(
      savedRequests,
      loggedUser,
      requestId,
      status
    );

    saveRequests(result.requests);

    return result.request;
  };

  return (
    <MaterialRequestContext.Provider
      value={{
        requests,
        submitRequest,
        updateRequestStatus,
        loadError,
      }}
    >
      {children}
    </MaterialRequestContext.Provider>
  );
}

export function useMaterialRequests() {
  const context = useContext(
    MaterialRequestContext
  );

  if (!context) {
    throw new Error(
      "useMaterialRequests must be used inside MaterialRequestProvider"
    );
  }

  return context;
}