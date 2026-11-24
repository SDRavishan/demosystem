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
const EMPTY_CATEGORIES = [];
const EMPTY_MATERIALS = [];
const EMPTY_MATERIAL_STATE = {
  scope: "",
  items: EMPTY_MATERIALS,
  error: "",
  loading: false,
  deletionAvailable: false,
};
const EMPTY_CATEGORY_STATE = {
  scope: "",
  items: EMPTY_CATEGORIES,
  units: [],
  error: "",
  loading: false,
  deletionAvailable: false,
};
const EMPTY_STATE = {
  scope: "",
  items: EMPTY_LOCATIONS,
  error: "",
  loading: false,
  deactivationAvailable: false,
};

export function InventoryProvider({ children }) {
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
  const [categoryState, setCategoryState] = useState(EMPTY_CATEGORY_STATE);
  const categoryRequest = useRef(0);
  const [materialState, setMaterialState] = useState(EMPTY_MATERIAL_STATE);
  const materialRequest = useRef(0);

  const loadMaterials = useCallback(
    async (signal) => {
      const serial = ++materialRequest.current;
      if (!scope) return;
      try {
        const result = await api("/materials", { signal });
        if (signal?.aborted || serial !== materialRequest.current) return;
        setMaterialState({
          scope,
          items: result.materials,
          error: "",
          loading: false,
          deletionAvailable: result.deletionAvailable === true,
        });
      } catch (error) {
        if (error.name === "AbortError" || serial !== materialRequest.current)
          return;
        setMaterialState((old) => ({
          ...EMPTY_MATERIAL_STATE,
          scope,
          items: old.scope === scope ? old.items : EMPTY_MATERIALS,
          error: error.message,
        }));
      }
    },
    [scope],
  );

  useEffect(() => {
    const controller = new AbortController();
    const reload = () => {
      loadMaterials(controller.signal);
    };
    if (scope) reload();
    window.addEventListener("focus", reload);
    window.addEventListener("inventory:materials-changed", reload);
    window.addEventListener("inventory:categories-changed", reload);
    return () => {
      controller.abort();
      window.removeEventListener("focus", reload);
      window.removeEventListener("inventory:materials-changed", reload);
      window.removeEventListener("inventory:categories-changed", reload);
    };
  }, [scope, loadMaterials]);

  const loadCategories = useCallback(
    async (signal) => {
      const serial = ++categoryRequest.current;
      if (!scope) return;
      try {
        const result = await api("/categories", { signal });
        if (signal?.aborted || serial !== categoryRequest.current) return;
        setCategoryState({
          scope,
          items: result.categories,
          units: result.units,
          error: "",
          loading: false,
          deletionAvailable: result.deletionAvailable === true,
        });
      } catch (error) {
        if (error.name === "AbortError" || serial !== categoryRequest.current)
          return;
        setCategoryState((old) => ({
          ...EMPTY_CATEGORY_STATE,
          scope,
          items: old.scope === scope ? old.items : EMPTY_CATEGORIES,
          units: old.scope === scope ? old.units : [],
          error: error.message,
        }));
      }
    },
    [scope],
  );

  useEffect(() => {
    const controller = new AbortController();
    const reload = () => {
      loadCategories(controller.signal);
    };
    if (scope) reload();
    window.addEventListener("focus", reload);
    window.addEventListener("inventory:categories-changed", reload);
    return () => {
      controller.abort();
      window.removeEventListener("focus", reload);
      window.removeEventListener("inventory:categories-changed", reload);
    };
  }, [scope, loadCategories]);

  const categories =
    categoryState.scope === scope && scope
      ? categoryState.items
      : EMPTY_CATEGORIES;
  const categoryUnits =
    categoryState.scope === scope ? categoryState.units : [];
  const categoriesLoading =
    Boolean(scope) && (categoryState.scope !== scope || categoryState.loading);
  const categoriesError =
    categoryState.scope === scope ? categoryState.error : "";
  const categoryDeletionAvailable =
    categoryState.scope === scope && categoryState.deletionAvailable;

  async function refreshCategories() {
    if (!scope) return;
    setCategoryState((old) => ({ ...old, loading: true, error: "" }));
    await loadCategories();
  }

  async function saveCategory(path, method, body, deletedCode = null) {
    if (!["ADMIN", "STORE_MANAGER"].includes(loggedUser?.role))
      throw new Error("You do not have permission to manage categories.");
    const owner = scope;
    categoryRequest.current += 1;
    let result;
    try {
      result = await api(path, { method, body });
    } catch (error) {
      setCategoryState((old) =>
        old.scope === owner ? { ...old, loading: false } : old,
      );
      throw error;
    }
    setCategoryState((old) => {
      if (old.scope !== owner) return old;
      let items;
      if (method === "DELETE") {
        items = old.items.filter((item) => item.code !== deletedCode);
      } else {
        const exists = old.items.some(
          (item) => item.code === result.category.code,
        );
        items = exists
          ? old.items.map((item) =>
              item.code === result.category.code ? result.category : item,
            )
          : [...old.items, result.category];
      }
      return {
        ...old,
        items: items.sort((a, b) => a.code.localeCompare(b.code)),
        error: "",
        loading: false,
      };
    });
    window.dispatchEvent(new Event("inventory:categories-changed"));
    return result.category;
  }

  async function addCategory(form) {
    return saveCategory("/categories", "POST", {
      code: form.code,
      name: form.name,
      defaultUnit: form.defaultUnit,
      description: form.description,
    });
  }
  async function updateCategory(code, form) {
    return saveCategory(`/categories/${encodeURIComponent(code)}`, "PUT", {
      name: form.name,
      defaultUnit: form.defaultUnit,
      description: form.description,
      version: form.version,
    });
  }
  async function deleteCategory(code, version) {
    return saveCategory(
      `/categories/${encodeURIComponent(code)}`,
      "DELETE",
      { version },
      code,
    );
  }

  const materialRecords =
    materialState.scope === scope && scope
      ? materialState.items
      : EMPTY_MATERIALS;
  const materials = useMemo(() => {
    const names = new Map(
      categories.map((category) => [category.code, category.name]),
    );
    return materialRecords.map((material) => ({
      ...material,
      category: names.get(material.categoryCode) ?? material.category,
    }));
  }, [materialRecords, categories]);
  const materialsLoading =
    Boolean(scope) && (materialState.scope !== scope || materialState.loading);
  const materialsError =
    materialState.scope === scope ? materialState.error : "";
  const materialDeletionAvailable =
    materialState.scope === scope && materialState.deletionAvailable;

  async function refreshMaterials() {
    if (!scope) return;
    setMaterialState((old) => ({ ...old, loading: true, error: "" }));
    await loadMaterials();
  }
  async function saveMaterial(path, method, body, deletedCode = null) {
    if (!["ADMIN", "STORE_MANAGER"].includes(loggedUser?.role))
      throw new Error("You do not have permission to manage materials.");
    const owner = scope;
    materialRequest.current += 1;
    let result;
    try {
      result = await api(path, { method, body });
    } catch (error) {
      setMaterialState((old) =>
        old.scope === owner ? { ...old, loading: false } : old,
      );
      throw error;
    }
    setMaterialState((old) => {
      if (old.scope !== owner) return old;
      const exists =
        method !== "DELETE" &&
        old.items.some((item) => item.code === result.material.code);
      const items =
        method === "DELETE"
          ? old.items.filter((item) => item.code !== deletedCode)
          : exists
            ? old.items.map((item) =>
                item.code === result.material.code ? result.material : item,
              )
            : [...old.items, result.material];
      return {
        ...old,
        items: items.sort((a, b) => a.code.localeCompare(b.code)),
        loading: false,
        error: "",
      };
    });
    window.dispatchEvent(new Event("inventory:materials-changed"));
    return result.material;
  }
  async function addMaterial(form) {
    return saveMaterial("/materials", "POST", {
      code: form.code,
      name: form.name,
      categoryCode: form.categoryCode,
      unit: form.unit,
      minimumStock: form.minimumStock,
    });
  }
  async function updateMaterial(code, form) {
    return saveMaterial(`/materials/${encodeURIComponent(code)}`, "PUT", {
      name: form.name,
      categoryCode: form.categoryCode,
      unit: form.unit,
      minimumStock: form.minimumStock,
      version: form.version,
    });
  }
  async function deleteMaterial(code, version) {
    return saveMaterial(
      `/materials/${encodeURIComponent(code)}`,
      "DELETE",
      { version },
      code,
    );
  }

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
        categoryUnits,
        categoriesLoading,
        categoriesError,
        categoryDeletionAvailable,
        refreshCategories,
        addCategory,
        updateCategory,
        deleteCategory,
        materials,
        materialsLoading,
        materialsError,
        materialDeletionAvailable,
        refreshMaterials,
        addMaterial,
        updateMaterial,
        deleteMaterial,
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
