import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useUsers } from "./UserContext";
import { api } from "../services/api";

const InventoryContext = createContext(null);
const EMPTY_LOCATIONS = [];
const EMPTY_STATE = {
  scope: "",
  items: EMPTY_LOCATIONS,
  error: "",
  loading: false,
  deactivationAvailable: false,
};

export function InventoryProvider({ children }) {
  // CATEGORY DATA
  const [categories, setCategories] = useState([
    {
      code: "C001",
      name: "Fabric",
      defaultUnit: "m",
      description: "Garment fabric materials (cotton, polyester, etc.)",
    },
    {
      code: "C002",
      name: "Thread",
      defaultUnit: "rolls",
      description: "Sewing thread materials",
    },
    {
      code: "C003",
      name: "Button",
      defaultUnit: "pcs",
      description: "Garment buttons and fasteners",
    },
    {
      code: "C004",
      name: "Zipper",
      defaultUnit: "pcs",
      description: "Zipper materials",
    },
    {
      code: "C005",
      name: "Interlining",
      defaultUnit: "m",
      description: "Interlining and fusible materials",
    },
    {
      code: "C006",
      name: "Velcro",
      defaultUnit: "m",
      description: "Velcro and hook & loop materials",
    },
    {
      code: "C007",
      name: "Labels",
      defaultUnit: "pcs",
      description: "Labels, tags and branding materials",
    },
    {
      code: "C008",
      name: "Elastic",
      defaultUnit: "m",
      description: "Elastic materials",
    },
  ]);

  // MATERIAL DATA
  const [materials, setMaterials] = useState([
    {
      code: "M001",
      name: "Cotton Fabric",
      category: "Fabric",
      unit: "m",
      minimumStock: 150,
    },
    {
      code: "M002",
      name: "Black Thread",
      category: "Thread",
      unit: "rolls",
      minimumStock: 50,
    },
    {
      code: "M003",
      name: "Button Type A",
      category: "Button",
      unit: "pcs",
      minimumStock: 300,
    },
    {
      code: "M004",
      name: "Zipper Black",
      category: "Zipper",
      unit: "pcs",
      minimumStock: 150,
    },
    {
      code: "M005",
      name: "Button Type B",
      category: "Button",
      unit: "pcs",
      minimumStock: 300,
    },
    {
      code: "M006",
      name: "White Thread",
      category: "Thread",
      unit: "rolls",
      minimumStock: 50,
    },
    {
      code: "M007",
      name: "White Fabric",
      category: "Fabric",
      unit: "m",
      minimumStock: 150,
    },
    {
      code: "M008",
      name: "Elastic",
      category: "Elastic",
      unit: "m",
      minimumStock: 100,
    },
  ]);

  const { loggedUser } = useUsers();
  const scope = loggedUser
    ? JSON.stringify([
        loggedUser.id,
        loggedUser.role,
        loggedUser.assignedLocation,
      ])
    : "";
  const [locationState, setLocationState] = useState(EMPTY_STATE);
  const requestNumber = useRef(0);

  const loadLocations = useCallback(
    async (signal) => {
      const serial = ++requestNumber.current;
      if (!scope) return;
      try {
        const result = await api("/locations", { signal });
        if (signal?.aborted || serial !== requestNumber.current) return;
        setLocationState({
          scope,
          items: result.locations,
          error: "",
          loading: false,
          deactivationAvailable: result.deactivationAvailable === true,
        });
      } catch (error) {
        if (error.name === "AbortError" || serial !== requestNumber.current)
          return;
        setLocationState((old) => ({
          scope,
          items: old.scope === scope ? old.items : EMPTY_LOCATIONS,
          error: error.message,
          loading: false,
          deactivationAvailable:
            old.scope === scope && old.deactivationAvailable,
        }));
      }
    },
    [scope],
  );

  useEffect(() => {
    const controller = new AbortController();
    const reload = () => {
      loadLocations(controller.signal);
    };
    if (scope) reload();
    window.addEventListener("focus", reload);
    window.addEventListener("inventory:locations-changed", reload);
    return () => {
      controller.abort();
      window.removeEventListener("focus", reload);
      window.removeEventListener("inventory:locations-changed", reload);
    };
  }, [scope, loadLocations]);

  const allLocations =
    locationState.scope === scope && scope
      ? locationState.items
      : EMPTY_LOCATIONS;
  const locations = useMemo(
    () => allLocations.filter((location) => location.isActive),
    [allLocations],
  );
  const locationsLoading =
    Boolean(scope) && (locationState.scope !== scope || locationState.loading);
  const locationsError =
    locationState.scope === scope ? locationState.error : "";
  const locationDeactivationAvailable =
    locationState.scope === scope && locationState.deactivationAvailable;

  async function refreshLocations() {
    setLocationState((old) => ({ ...old, loading: true, error: "" }));
    await loadLocations();
  }

  async function saveLocation(path, method, body) {
    if (loggedUser?.role !== "ADMIN")
      throw new Error("Administrator access is required.");
    // Invalidate older GETs; they must not overwrite the saved location.
    requestNumber.current += 1;
    const owner = scope;
    const result = await api(path, { method, body });
    setLocationState((old) => {
      if (old.scope !== owner) return old;
      const exists = old.items.some(
        (item) => item.code === result.location.code,
      );
      const items = exists
        ? old.items.map((item) =>
            item.code === result.location.code ? result.location : item,
          )
        : [...old.items, result.location];
      return {
        ...old,
        items: items.sort((a, b) => a.code.localeCompare(b.code)),
        error: "",
        loading: false,
      };
    });
    // Refresh active choices in UserContext and other location consumers.
    window.dispatchEvent(new Event("inventory:locations-changed"));
    return result.location;
  }

  async function addLocation(form) {
    return saveLocation("/locations", "POST", {
      code: form.code,
      name: form.name,
      contactNumber: form.contactNumber,
    });
  }
  async function updateLocation(code, form) {
    return saveLocation(`/locations/${encodeURIComponent(code)}`, "PUT", {
      name: form.name,
      contactNumber: form.contactNumber,
      version: form.version,
    });
  }
  async function setLocationActive(code, isActive, version) {
    return saveLocation(
      `/locations/${encodeURIComponent(code)}/status`,
      "PUT",
      { isActive, version },
    );
  }

  return (
    <InventoryContext.Provider
      value={{
        categories,
        setCategories,
        materials,
        setMaterials,
        locations,
        allLocations,
        locationsLoading,
        locationsError,
        locationDeactivationAvailable,
        refreshLocations,
        addLocation,
        updateLocation,
        setLocationActive,
      }}
    >
      {children}
    </InventoryContext.Provider>
  );
}

export function useInventory() {
  const context = useContext(InventoryContext);
  if (!context)
    throw new Error("useInventory must be used inside InventoryProvider");
  return context;
}
