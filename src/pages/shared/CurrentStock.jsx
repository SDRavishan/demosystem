import { useMemo, useState } from "react";
import { useInventory } from "../../context/InventoryContext";
import { useUsers } from "../../context/UserContext";
import { useWarehouseStock } from "../../context/WarehouseStockContext";

function CurrentStock({ Layout }) {
  const {
    locations: activeLocations,
    allLocations,
    materials,
  } = useInventory();
  const { loggedUser } = useUsers();
  const { warehouseStock, stockLoading, stockError, refreshStock } =
    useWarehouseStock();

  const [search, setSearch] = useState("");
  const [selectedLocation, setSelectedLocation] = useState("ALL");

  const role = loggedUser?.role;
  const isAdmin = role === "ADMIN";
  const locations = isAdmin ? allLocations : activeLocations;
  const assignedLocation = loggedUser?.assignedLocation;

  const selectedLocationCode = isAdmin ? selectedLocation : assignedLocation;

  const normalizedMaterials = useMemo(() => {
    return (materials ?? []).map((item) => ({
      code: String(item.code ?? item.materialCode ?? ""),
      name: String(item.name ?? item.materialName ?? ""),
      category: String(item.category ?? item.categoryName ?? "-"),
      unit: String(item.unit ?? ""),
      minimumStockLevel: Number(
        item.minimumStockLevel ?? item.minStockLevel ?? item.minimumStock ?? 0,
      ),
    }));
  }, [materials]);

  const stockRows = useMemo(() => {
    return warehouseStock
      .filter((item) => {
        if (!isAdmin && !assignedLocation) {
          return false;
        }

        if (selectedLocationCode === "ALL") {
          return isAdmin;
        }

        return item.locationCode === selectedLocationCode;
      })
      .map((item) => {
        const material = normalizedMaterials.find(
          (m) => m.code === item.materialCode,
        );

        const quantity = Number(item.quantity ?? 0);

        const minimumLevel = Number(
          material?.minimumStockLevel ?? item.minimumStockLevel ?? 0,
        );

        const location = (locations ?? []).find(
          (loc) => loc.code === item.locationCode,
        );

        let stockStatus = "Normal";

        if (quantity < minimumLevel) {
          stockStatus = "Low Stock";
        } else if (quantity === minimumLevel) {
          stockStatus = "Warning";
        }

        return {
          locationCode: item.locationCode,
          locationName: location?.name ?? item.locationCode,
          materialCode: item.materialCode,
          materialName: material?.name ?? item.materialName,
          category: material?.category ?? "-",
          quantity,
          unit: material?.unit || item.unit,
          minimumLevel,
          stockStatus,
        };
      })
      .filter((row) => {
        const query = search.trim().toLowerCase();

        return (
          row.materialCode.toLowerCase().includes(query) ||
          row.materialName.toLowerCase().includes(query) ||
          row.locationCode.toLowerCase().includes(query)
        );
      })
      .sort((a, b) => a.materialName.localeCompare(b.materialName));
  }, [
    warehouseStock,
    normalizedMaterials,
    locations,
    isAdmin,
    assignedLocation,
    selectedLocationCode,
    search,
  ]);

  const lowStockCount = stockRows.filter(
    (item) => item.stockStatus === "Low Stock",
  ).length;

  const warningCount = stockRows.filter(
    (item) => item.stockStatus === "Warning",
  ).length;

  const normalCount = stockRows.filter(
    (item) => item.stockStatus === "Normal",
  ).length;

  const getStatusStyle = (status) => {
    if (status === "Low Stock") {
      return "bg-red-50 text-red-600";
    }

    if (status === "Warning") {
      return "bg-amber-50 text-amber-600";
    }

    return "bg-green-50 text-green-600";
  };

  return (
    <Layout>
      <div className="w-full pb-8">
        {/* HEADER */}
        <div>
          <h1 className="text-[30px] font-semibold text-[#102040]">
            Current Stock
          </h1>

          <p className="mt-1 text-[14px] text-[#5F7399]">
            View available materials and stock levels across storage locations.
          </p>
        </div>

        {stockError && (
          <div
            role="alert"
            className="mt-5 rounded-lg bg-red-50 p-4 text-sm text-red-700"
          >
            <p>{stockError} Previously loaded figures may be out of date.</p>
            <button
              type="button"
              onClick={refreshStock}
              className="mt-3 rounded-lg bg-blue-600 px-4 py-2 text-white"
            >
              Retry
            </button>
          </div>
        )}
        {stockLoading && (
          <p role="status" className="mt-4 text-sm text-[#5F7399]">
            Refreshing stock…
          </p>
        )}
        {!isAdmin && !assignedLocation && (
          <p role="alert" className="mt-4 text-sm text-red-600">
            No location is assigned. Contact the administrator.
          </p>
        )}
        {/* SUMMARY */}
        <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
          {[
            {
              label: "Normal Stock",
              value: normalCount,
              icon: "inventory_2",
              color: "text-green-600",
              bg: "bg-green-50",
            },
            {
              label: "Warning Stock",
              value: warningCount,
              icon: "warning",
              color: "text-amber-600",
              bg: "bg-amber-50",
            },
            {
              label: "Low Stock Items",
              value: lowStockCount,
              icon: "error",
              color: "text-red-600",
              bg: "bg-red-50",
            },
          ].map((card) => (
            <div
              key={card.label}
              className="flex items-center justify-between rounded-xl border border-[#D6E0EE] bg-white p-5 shadow-sm"
            >
              <div>
                <p className="text-[13px] text-[#5F7399]">{card.label}</p>

                <h2 className="mt-2 text-[29px] font-semibold text-[#102040]">
                  {stockLoading || stockError ? "—" : card.value}
                </h2>
              </div>

              <div
                className={`flex h-[54px] w-[54px] items-center justify-center rounded-xl ${card.bg}`}
              >
                <span
                  className={`material-symbols-outlined text-[30px] ${card.color}`}
                >
                  {card.icon}
                </span>
              </div>
            </div>
          ))}
        </div>

        {/* MAIN CARD */}
        <div className="mt-6 rounded-xl border border-[#D6E0EE] bg-white p-5 shadow-sm">
          <div className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
            <div>
              <h2 className="text-[20px] font-semibold text-[#102040]">
                Stock Details
              </h2>

              <p className="mt-1 text-[13px] text-[#5F7399]">
                {stockRows.length} stock records
              </p>
            </div>

            <div className="flex flex-col gap-3 sm:flex-row">
              <input
                type="text"
                placeholder="Search materials..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="h-[44px] w-full rounded-lg border border-[#D6E0EE] px-4 text-[13px] text-[#102040] outline-none focus:border-[#F20D24] sm:w-[250px]"
              />

              {isAdmin ? (
                <select
                  value={selectedLocation}
                  onChange={(e) => setSelectedLocation(e.target.value)}
                  className="h-[44px] rounded-lg border border-[#D6E0EE] bg-white px-3 text-[13px] text-[#102040] outline-none focus:border-[#F20D24]"
                >
                  <option value="ALL">All Locations</option>

                  {(locations ?? []).map((location) => (
                    <option key={location.code} value={location.code}>
                      {location.code} - {location.name}
                    </option>
                  ))}
                </select>
              ) : (
                <div className="flex h-[44px] items-center rounded-lg border border-[#D6E0EE] bg-[#F3F6FA] px-4 text-[13px] text-[#5F7399]">
                  {assignedLocation
                    ? ((locations ?? []).find(
                        (loc) => loc.code === assignedLocation,
                      )?.name ?? assignedLocation)
                    : "No location assigned"}
                </div>
              )}
            </div>
          </div>

          {/* TABLE */}
          <div className="mt-5 max-h-[520px] overflow-auto">
            <table className="w-full min-w-[850px] border-collapse text-left">
              <thead className="sticky top-0 z-10 bg-[#F4F6FA]">
                <tr>
                  {[
                    "Material Code",
                    "Material Name",
                    "Location",
                    "Quantity",
                    "Unit",
                    "Minimum Level",
                    "Stock Status",
                  ].map((title) => (
                    <th
                      key={title}
                      className="whitespace-nowrap px-4 py-4 text-[13px] font-semibold text-[#102040]"
                    >
                      {title}
                    </th>
                  ))}
                </tr>
              </thead>

              <tbody>
                {stockRows.length > 0 ? (
                  stockRows.map((row) => (
                    <tr
                      key={`${row.locationCode}-${row.materialCode}`}
                      className="border-b border-[#D6E0EE] hover:bg-[#F8FAFD]"
                    >
                      <td className="px-4 py-4 text-[13px] font-medium text-[#102040]">
                        {row.materialCode}
                      </td>

                      <td className="px-4 py-4 text-[13px] text-[#102040]">
                        {row.materialName}
                      </td>

                      <td className="px-4 py-4 text-[13px] text-[#102040]">
                        {row.locationCode}
                      </td>

                      <td className="px-4 py-4 text-[13px] font-semibold text-[#102040]">
                        {row.quantity}
                      </td>

                      <td className="px-4 py-4 text-[13px] text-[#102040]">
                        {row.unit}
                      </td>

                      <td className="px-4 py-4 text-[13px] text-[#102040]">
                        {row.minimumLevel}
                      </td>

                      <td className="px-4 py-4">
                        <span
                          className={`inline-flex rounded-full px-3 py-1 text-[12px] font-medium ${getStatusStyle(row.stockStatus)}`}
                        >
                          {row.stockStatus}
                        </span>
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td
                      colSpan={7}
                      className="px-4 py-12 text-center text-[14px] text-[#5F7399]"
                    >
                      {stockLoading
                        ? "Loading stock…"
                        : stockError
                          ? "Stock could not be loaded. Use Retry above."
                          : "No stock records found. Record the first Stock In to create a stock record."}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </Layout>
  );
}

export default CurrentStock;
