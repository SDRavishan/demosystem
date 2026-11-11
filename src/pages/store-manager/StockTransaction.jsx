import { useMemo, useState } from "react";
import StoreManagerLayout from "../../layouts/StoreManagerLayout";
import { useUsers } from "../../context/UserContext";
import { useInventory } from "../../context/InventoryContext";
import { useWarehouseStock } from "../../context/WarehouseStockContext";

const today = () => {
  const d = new Date();

  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
};

// Normalize material master data.
function normalizeMaterial(item) {
  return {
    code: String(item.code ?? item.materialCode ?? ""),
    name: String(item.name ?? item.materialName ?? ""),
    unit: String(item.unit ?? ""),

    minimumStockLevel: Number(
      item.minimumStockLevel ??
        item.minStockLevel ??
        item.minimumStock ??
        0
    ),

    status: item.status,
    isActive: item.isActive,
  };
}

function isActiveMaterial(material) {
  if (material.isActive === false) return false;

  const status = String(material.status ?? "").toLowerCase();

  return !["inactive", "disabled"].includes(status);
}

const inputClass =
  "h-[48px] w-full rounded-lg border border-[#D6E0EE] " +
  "bg-white px-4 text-[14px] text-[#102040] outline-none " +
  "focus:border-[#F20D24]";

const readOnlyClass =
  "h-[48px] w-full rounded-lg border border-[#D6E0EE] " +
  "bg-[#F3F6FA] px-4 text-[14px] text-[#5F7399]";

const labelClass =
  "mb-2 block text-[14px] font-medium text-[#102040]";

function StockTransaction() {
  const { loggedUser } = useUsers();
  const { materials, locations } = useInventory();

  const { warehouseStock, recordStockTransaction } =
    useWarehouseStock();

  const [activeTab, setActiveTab] = useState("STOCK_IN");
  const [materialCode, setMaterialCode] = useState("");
  const [quantity, setQuantity] = useState("");
  const [transactionDate, setTransactionDate] = useState(today);
  const [notes, setNotes] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [saving, setSaving] = useState(false);

  const isStoreManager =
    loggedUser?.role === "STORE_MANAGER";

  const assignedLocation = isStoreManager
    ? loggedUser?.assignedLocation
    : null;

  const location = (locations ?? []).find(
    (item) => item.code === assignedLocation
  );

  // All active registered materials.
  const activeMaterials = useMemo(() => {
    return (materials ?? [])
      .map(normalizeMaterial)
      .filter(
        (item) =>
          item.code &&
          item.name &&
          item.unit &&
          isActiveMaterial(item)
      )
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [materials]);

  // Stock belonging to the assigned warehouse.
  const locationStock = useMemo(() => {
    if (!assignedLocation) return [];

    return warehouseStock.filter(
      (item) => item.locationCode === assignedLocation
    );
  }, [warehouseStock, assignedLocation]);

  // Stock In: all active materials.
  // Stock Out: materials with available stock in this warehouse.
  const dropdownMaterials = useMemo(() => {
    if (!assignedLocation) return [];

    if (activeTab === "STOCK_IN") {
      return activeMaterials;
    }

    return activeMaterials.filter((material) =>
      locationStock.some(
        (stock) =>
          stock.materialCode === material.code &&
          Number(stock.quantity) > 0
      )
    );
  }, [
    activeTab,
    assignedLocation,
    activeMaterials,
    locationStock,
  ]);

  const selectedMaterial = activeMaterials.find(
    (item) => item.code === materialCode
  );

  const stockRecord = locationStock.find(
    (item) => item.materialCode === materialCode
  );

  const currentStock = Number(stockRecord?.quantity ?? 0);

  const minimumLevel = Number(
    selectedMaterial?.minimumStockLevel ?? 0
  );

  const enteredQuantity = Number(quantity);

  // Allow stock out up to the full available quantity.
  const maxAllowedOut = currentStock;

  const remainingStock = currentStock - enteredQuantity;

  const validEnteredQuantity =
    quantity.trim() !== "" &&
    Number.isFinite(enteredQuantity) &&
    enteredQuantity > 0;

  // Block transactions exceeding available stock.
  const insufficientStock = Boolean(
    activeTab === "STOCK_OUT" &&
      selectedMaterial &&
      validEnteredQuantity &&
      enteredQuantity > currentStock
  );

  // Warn when remaining stock will be below the minimum.
  // This warning does not block saving.
  const lowStockWarning = Boolean(
    activeTab === "STOCK_OUT" &&
      selectedMaterial &&
      validEnteredQuantity &&
      !insufficientStock &&
      remainingStock < minimumLevel
  );

  const resetFields = () => {
    setMaterialCode("");
    setQuantity("");
    setTransactionDate(today());
    setNotes("");
    setError("");
    setSuccess("");
  };

  const handleTabChange = (type) => {
    setActiveTab(type);
    resetFields();
  };

  const handleSubmit = (event) => {
    event.preventDefault();

    if (saving) return;

    setError("");
    setSuccess("");

    if (
      !isStoreManager ||
      !assignedLocation ||
      !location
    ) {
      setError(
        "No valid storage location is assigned to your account."
      );
      return;
    }

    if (
      !selectedMaterial ||
      !dropdownMaterials.some(
        (item) => item.code === selectedMaterial.code
      )
    ) {
      setError("Please select a valid material.");
      return;
    }

    if (!validEnteredQuantity) {
      setError("Quantity must be greater than zero.");
      return;
    }

    if (insufficientStock) {
      setError(
        `Insufficient Stock! Available: ${currentStock} ` +
          `${selectedMaterial.unit}. Requested: ` +
          `${enteredQuantity} ${selectedMaterial.unit}.`
      );
      return;
    }

    if (!transactionDate || transactionDate > today()) {
      setError(
        "Please select a valid transaction date that is not in the future."
      );
      return;
    }

    if (notes.length > 200) {
      setError("Notes cannot exceed 200 characters.");
      return;
    }

    setSaving(true);

    try {
      const result = recordStockTransaction({
        type: activeTab,
        material: selectedMaterial,
        locationCode: assignedLocation,
        quantity: enteredQuantity,
        date: transactionDate,
        notes,
        performedBy: loggedUser.id,
      });

      const transactionLabel =
        activeTab === "STOCK_IN" ? "Stock In" : "Stock Out";

      setSuccess(
        `${transactionLabel} saved successfully! ` +
          `Transaction: ${result.transaction.id}. ` +
          `Updated stock: ${result.newQuantity} ` +
          `${selectedMaterial.unit}.`
      );

      setMaterialCode("");
      setQuantity("");
      setNotes("");
      setTransactionDate(today());
    } catch (err) {
      setError(
        err?.message ?? "Failed to save transaction."
      );
    } finally {
      setSaving(false);
    }
  };

  if (!isStoreManager) {
    return (
      <StoreManagerLayout>
        <div className="rounded-xl bg-white p-6">
          <h2 className="text-xl font-semibold text-red-600">
            Access Denied
          </h2>

          <p className="mt-2 text-sm text-[#5F7399]">
            Stock transactions can only be recorded by Store
            Managers.
          </p>
        </div>
      </StoreManagerLayout>
    );
  }

  if (!location) {
    return (
      <StoreManagerLayout>
        <div className="rounded-xl bg-white p-6">
          <h2 className="text-xl font-semibold text-[#102040]">
            Storage Location Not Assigned
          </h2>

          <p className="mt-2 text-sm text-[#5F7399]">
            Please contact the administrator to assign a valid
            storage location.
          </p>
        </div>
      </StoreManagerLayout>
    );
  }

  return (
    <StoreManagerLayout>
      <div className="w-full pb-8">
        {/* PAGE HEADER */}
        <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
          <div>
            <h1 className="text-[30px] font-semibold text-[#102040]">
              Stock Transaction
            </h1>

            <p className="mt-1 text-[14px] text-[#5F7399]">
              Record stock in and stock out transactions for
              your assigned location.
            </p>
          </div>

          <div className="flex items-center gap-3 rounded-xl border border-[#D6E0EE] bg-[#EFF4FC] px-4 py-3">
            <span className="material-symbols-outlined text-[27px] text-[#F20D24]">
              location_on
            </span>

            <div>
              <p className="text-[12px] text-[#5F7399]">
                Your Storage Location
              </p>

              <p className="text-[14px] font-semibold text-[#102040]">
                {location.code} - {location.name}
              </p>
            </div>
          </div>
        </div>

        {/* TABS */}
        <div className="mt-6 grid grid-cols-2 gap-1 rounded-xl border border-[#D6E0EE] bg-white p-1">
          <button
            type="button"
            onClick={() => handleTabChange("STOCK_IN")}
            className={`h-[52px] rounded-lg text-[15px] font-semibold transition ${
              activeTab === "STOCK_IN"
                ? "bg-[#F20D24] text-white"
                : "bg-white text-[#102040] hover:bg-[#F4F8FC]"
            }`}
          >
            Stock In
          </button>

          <button
            type="button"
            onClick={() => handleTabChange("STOCK_OUT")}
            className={`h-[52px] rounded-lg text-[15px] font-semibold transition ${
              activeTab === "STOCK_OUT"
                ? "bg-[#F20D24] text-white"
                : "bg-white text-[#102040] hover:bg-[#F4F8FC]"
            }`}
          >
            Stock Out
          </button>
        </div>

        {/* FORM CARD */}
        <div className="mt-4 rounded-xl border border-[#D6E0EE] bg-white p-6 shadow-sm sm:p-7">
          <div className="mb-7 flex items-center gap-4">
            <div
              className={`flex h-[52px] w-[52px] shrink-0 items-center justify-center rounded-full ${
                activeTab === "STOCK_IN"
                  ? "bg-[#22B573]"
                  : "bg-[#F20D24]"
              }`}
            >
              <span className="material-symbols-outlined text-[28px] text-white">
                {activeTab === "STOCK_IN"
                  ? "download"
                  : "upload"}
              </span>
            </div>

            <div>
              <h2 className="text-[21px] font-semibold text-[#102040]">
                {activeTab === "STOCK_IN"
                  ? "Stock In Transaction"
                  : "Stock Out Transaction"}
              </h2>

              <p className="text-[13px] text-[#5F7399]">
                {activeTab === "STOCK_IN"
                  ? "Record new materials received into stock."
                  : "Record materials issued from stock."}
              </p>
            </div>
          </div>

          <form onSubmit={handleSubmit}>
            {/* MATERIAL AND LOCATION */}
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-[1.5fr_1fr]">
              <div>
                <label
                  htmlFor="transaction-material"
                  className={labelClass}
                >
                  Material{" "}
                  <span className="text-red-600">*</span>
                </label>

                <select
                  id="transaction-material"
                  className={inputClass}
                  value={materialCode}
                  onChange={(e) => {
                    setMaterialCode(e.target.value);
                    setQuantity("");
                    setError("");
                    setSuccess("");
                  }}
                  required
                >
                  <option value="">Select Material</option>

                  {dropdownMaterials.map((material) => (
                    <option
                      key={material.code}
                      value={material.code}
                    >
                      {material.code} - {material.name}
                    </option>
                  ))}
                </select>

                {dropdownMaterials.length === 0 && (
                  <p className="mt-2 text-[12px] text-red-600">
                    {activeTab === "STOCK_IN"
                      ? "No active materials are registered."
                      : "No materials with available stock in this location."}
                  </p>
                )}
              </div>

              <div>
                <label
                  htmlFor="transaction-location"
                  className={labelClass}
                >
                  Storage Location
                </label>

                <input
                  id="transaction-location"
                  className={readOnlyClass}
                  value={`${location.code} - ${location.name}`}
                  readOnly
                />
              </div>
            </div>

            {/* STOCK, UNIT, QUANTITY AND DATE */}
            <div className="mt-6 grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-4">
              <div>
                <label
                  htmlFor="transaction-current-stock"
                  className={labelClass}
                >
                  Current Stock
                </label>

                <input
                  id="transaction-current-stock"
                  className={readOnlyClass}
                  value={
                    selectedMaterial ? currentStock : "-"
                  }
                  readOnly
                />
              </div>

              <div>
                <label
                  htmlFor="transaction-unit"
                  className={labelClass}
                >
                  Unit
                </label>

                <input
                  id="transaction-unit"
                  className={readOnlyClass}
                  value={selectedMaterial?.unit ?? "-"}
                  readOnly
                />
              </div>

              <div>
                <label
                  htmlFor="transaction-quantity"
                  className={labelClass}
                >
                  {activeTab === "STOCK_IN"
                    ? "Quantity to Add"
                    : "Quantity to Issue"}{" "}
                  <span className="text-red-600">*</span>
                </label>

                <input
                  id="transaction-quantity"
                  className={inputClass}
                  type="number"
                  min="0"
                  step="any"
                  placeholder="Enter quantity"
                  value={quantity}
                  onChange={(e) => {
                    setQuantity(e.target.value);
                    setError("");
                    setSuccess("");
                  }}
                  required
                />
              </div>

              <div>
                <label
                  htmlFor="transaction-date"
                  className={labelClass}
                >
                  Date{" "}
                  <span className="text-red-600">*</span>
                </label>

                <input
                  id="transaction-date"
                  className={inputClass}
                  type="date"
                  value={transactionDate}
                  max={today()}
                  onChange={(e) => {
                    setTransactionDate(e.target.value);
                    setError("");
                    setSuccess("");
                  }}
                  required
                />
              </div>
            </div>

            {/* STOCK OUT INFORMATION */}
            {activeTab === "STOCK_OUT" &&
              selectedMaterial && (
                <div className="mt-5 flex flex-wrap gap-5 rounded-lg bg-[#F4F8FC] px-4 py-3 text-[13px]">
                  <p className="text-[#5F7399]">
                    Minimum Stock Level:{" "}
                    <strong className="text-[#102040]">
                      {minimumLevel} {selectedMaterial.unit}
                    </strong>
                  </p>

                  <p className="text-[#5F7399]">
                    Maximum Allowed Stock Out:{" "}
                    <strong className="text-[#102040]">
                      {maxAllowedOut}{" "}
                      {selectedMaterial.unit}
                    </strong>
                  </p>

                  {validEnteredQuantity &&
                    !insufficientStock && (
                      <p className="text-[#5F7399]">
                        Remaining After Issue:{" "}
                        <strong className="text-[#102040]">
                          {remainingStock}{" "}
                          {selectedMaterial.unit}
                        </strong>
                      </p>
                    )}
                </div>
              )}

            {/* NOTES */}
            <div className="mt-6">
              <label
                htmlFor="transaction-notes"
                className={labelClass}
              >
                Notes (Optional)
              </label>

              <div className="relative">
                <textarea
                  id="transaction-notes"
                  rows={3}
                  maxLength={200}
                  value={notes}
                  onChange={(e) => {
                    setNotes(e.target.value);
                    setError("");
                    setSuccess("");
                  }}
                  placeholder="Enter any additional notes..."
                  className="min-h-[90px] w-full resize-y rounded-lg border border-[#D6E0EE] p-4 pb-8 text-[14px] text-[#102040] outline-none focus:border-[#F20D24]"
                />

                <span className="absolute bottom-3 right-4 text-[12px] text-[#8BA0BC]">
                  {notes.length}/200
                </span>
              </div>
            </div>

            {/* INSUFFICIENT STOCK: BLOCK SAVING */}
            {insufficientStock && (
              <div
                role="alert"
                className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3"
              >
                <p className="text-[14px] font-semibold text-red-700">
                  Insufficient Stock
                </p>

                <p className="mt-1 text-[13px] leading-6 text-red-600">
                  Available: {currentStock}{" "}
                  {selectedMaterial.unit}. Requested:{" "}
                  {enteredQuantity}{" "}
                  {selectedMaterial.unit}.
                </p>
              </div>
            )}

            {/* LOW STOCK: WARN BUT ALLOW SAVING */}
            {lowStockWarning && (
              <div
                role="status"
                className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3"
              >
                <p className="text-[14px] font-semibold text-amber-800">
                  Low Stock Warning
                </p>

                <p className="mt-1 text-[13px] leading-6 text-amber-700">
                  After this transaction, remaining stock
                  will be{" "}
                  <strong>
                    {remainingStock}{" "}
                    {selectedMaterial.unit}
                  </strong>
                  . This is below the minimum level of{" "}
                  <strong>
                    {minimumLevel}{" "}
                    {selectedMaterial.unit}
                  </strong>
                  . You can still save this transaction.
                </p>
              </div>
            )}

            {/* ERROR */}
            {error && (
              <div
                role="alert"
                className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-[13px] text-red-700"
              >
                {error}
              </div>
            )}

            {/* SUCCESS */}
            {success && (
              <div
                role="status"
                className="mt-4 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-[13px] text-green-700"
              >
                {success}
              </div>
            )}

            {/* ACTION BUTTONS */}
            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                onClick={resetFields}
                disabled={saving}
                className="h-[46px] min-w-[110px] rounded-lg border border-[#D6E0EE] bg-white px-6 text-[14px] font-medium text-[#102040] hover:bg-[#F4F8FC] disabled:cursor-not-allowed disabled:opacity-50"
              >
                Clear
              </button>

              <button
                type="submit"
                disabled={
                  saving ||
                  !selectedMaterial ||
                  !validEnteredQuantity ||
                  insufficientStock
                }
                className={`h-[46px] min-w-[165px] rounded-lg px-6 text-[14px] font-semibold text-white transition disabled:cursor-not-allowed disabled:opacity-50 ${
                  activeTab === "STOCK_IN"
                    ? "bg-[#22A66F] hover:bg-[#188B5B]"
                    : "bg-[#F20D24] hover:bg-[#D80B20]"
                }`}
              >
                {saving
                  ? "Saving..."
                  : activeTab === "STOCK_IN"
                    ? "Save Stock In"
                    : "Save Stock Out"}
              </button>
            </div>
          </form>
        </div>
      </div>
    </StoreManagerLayout>
  );
}

export default StockTransaction;