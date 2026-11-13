import { useState } from "react";
import StatCard from "../../components/StatCard";
import StockSummaryTable from "../../components/StockSummaryTable";

import { useInventory } from "../../context/InventoryContext";
import { useUsers } from "../../context/UserContext";
import { useWarehouseStock } from "../../context/WarehouseStockContext";
import { useMaterialRequests } from "../../context/MaterialRequestContext";

const STATUS_CLASSES = {
  PENDING: "bg-amber-50 text-amber-700",
  APPROVED: "bg-green-50 text-green-700",
  REJECTED: "bg-red-50 text-red-600",
};

const STATUS_LABELS = {
  PENDING: "Pending",
  APPROVED: "Approved",
  REJECTED: "Rejected",
};

function numberText(value) {
  return Number(value).toLocaleString("en-GB", {
    maximumFractionDigits: 10,
  });
}

function dateText(value) {
  if (!value) return "-";

  // Preserve date-only values without UTC conversion.
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [year, month, day] = value.split("-");
    return `${day}/${month}/${year}`;
  }

  const date = new Date(value);

  return Number.isNaN(date.getTime())
    ? "-"
    : date.toLocaleDateString("en-GB");
}

function makeStat(title, value, icon, iconBg, iconColor) {
  return {
    title,
    value,
    icon,
    iconBg,
    iconColor,
  };
}

function StockOverviewPanel({
  rows,
  locations,
  assignedLocation,
  isAdmin,
  error,
}) {
  const [selectedLocation, setSelectedLocation] = useState("ALL");

  const validSelectedLocation =
    selectedLocation === "ALL" ||
    locations.some((location) => location.code === selectedLocation)
      ? selectedLocation
      : "ALL";

  const locationCode = isAdmin
    ? validSelectedLocation
    : assignedLocation;

  const selectedRows =
    locationCode === "ALL"
      ? rows
      : rows.filter((row) => row.locationCode === locationCode);

  const counts = [
    {
      label: "Normal Stock",
      value: selectedRows.filter((row) => row.status === "NORMAL").length,
      color: "#16A34A",
    },
    {
      label: "Warning Stock",
      value: selectedRows.filter((row) => row.status === "WARNING").length,
      color: "#D97706",
    },
    {
      label: "Low Stock",
      value: selectedRows.filter((row) => row.status === "LOW").length,
      color: "#F20D24",
    },
  ];

  return (
    <section className="rounded-xl bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[21px] font-semibold text-[var(--dark)]">
            Stock Overview
          </h2>

          <p className="mt-1 text-[12px] text-[var(--secondary)]">
            Current stock records by status
          </p>
        </div>

        {isAdmin ? (
          <select
            aria-label="Stock overview location"
            value={validSelectedLocation}
            onChange={(event) =>
              setSelectedLocation(event.target.value)
            }
            className="h-10 max-w-full rounded-lg border border-[var(--border)] bg-white px-3 text-[12px] text-[var(--dark)] outline-none"
          >
            <option value="ALL">All Locations</option>

            {locations.map((location) => (
              <option key={location.code} value={location.code}>
                {location.code} - {location.name}
              </option>
            ))}
          </select>
        ) : (
          <span className="rounded-lg bg-[#EAF2FE] px-3 py-2 text-[12px] text-[#315B91]">
            {assignedLocation}
          </span>
        )}
      </div>

      {error ? (
        <p className="mt-8 text-[13px] text-red-600">
          Stock data could not be loaded.
        </p>
      ) : selectedRows.length === 0 ? (
        <div className="flex min-h-[240px] items-center justify-center">
          <p className="text-[13px] text-[var(--secondary)]">
            No stock records found for this location.
          </p>
        </div>
      ) : (
        <div className="mt-7 space-y-6 pb-4">
          {counts.map((item) => {
            const percentage =
              (item.value / selectedRows.length) * 100;

            return (
              <div key={item.label}>
                <div className="mb-2 flex items-center justify-between gap-3">
                  <span className="text-[13px] text-[var(--dark)]">
                    {item.label}
                  </span>

                  <span className="text-[13px] font-semibold text-[var(--dark)]">
                    {item.value}
                  </span>
                </div>

                <div
                  role="progressbar"
                  aria-label={item.label}
                  aria-valuemin={0}
                  aria-valuemax={selectedRows.length}
                  aria-valuenow={item.value}
                  className="h-3 overflow-hidden rounded-full bg-[#EEF2F7]"
                >
                  <div
                    className="h-full rounded-full transition-[width] duration-300"
                    style={{
                      width: `${percentage}%`,
                      backgroundColor: item.color,
                    }}
                  />
                </div>
              </div>
            );
          })}

          <p className="border-t border-[var(--border)] pt-4 text-[12px] text-[var(--secondary)]">
            {selectedRows.length} stock records. Counts represent
            material-location records, not total quantities.
          </p>
        </div>
      )}
    </section>
  );
}

function LowStockPanel({ rows, error }) {
  return (
    <section className="rounded-xl bg-white p-5 shadow-sm">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-[21px] font-semibold text-[var(--dark)]">
          Low Stock Materials
        </h2>

        <span className="rounded-full bg-red-50 px-3 py-1 text-[12px] font-medium text-red-600">
          {error ? "-" : rows.length}
        </span>
      </div>

      {error ? (
        <p className="mt-6 text-[13px] text-red-600">
          Stock data could not be loaded.
        </p>
      ) : rows.length === 0 ? (
        <div className="flex min-h-[240px] items-center justify-center">
          <div className="text-center">
            <p className="text-[14px] font-medium text-[var(--dark)]">
              No low stock items
            </p>

            <p className="mt-2 text-[12px] text-[var(--secondary)]">
              No recorded stock balances are below their minimum levels.
            </p>
          </div>
        </div>
      ) : (
        <div className="mt-3 max-h-[300px] overflow-y-auto pr-2">
          {rows.map((item) => (
            <div
              key={`${item.locationCode}-${item.materialCode}`}
              className="flex items-start justify-between gap-3 border-b border-[var(--border)] py-3 last:border-b-0"
            >
              <div className="min-w-0">
                <p className="text-[14px] font-medium text-[var(--dark)]">
                  {item.materialName}
                </p>

                <p className="mt-1 text-[12px] text-[var(--secondary)]">
                  {item.materialCode}
                </p>

                <p className="mt-1 text-[12px] text-[var(--secondary)]">
                  {numberText(item.quantity)} {item.unit} available
                </p>

                <p className="text-[12px] text-[var(--secondary)]">
                  Minimum: {numberText(item.minimum)} {item.unit}
                </p>

                <p className="mt-1 text-[12px] text-[var(--secondary)]">
                  {item.locationCode} - {item.locationName}
                </p>
              </div>

              <span className="mt-1 shrink-0 rounded-full bg-red-50 px-3 py-1 text-[11px] font-medium text-red-600">
                Low
              </span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function RecentRequests({ requests, error }) {
  return (
    <section className="mt-5 rounded-xl bg-white p-5 shadow-sm">
      <h2 className="text-[21px] font-semibold text-[var(--dark)]">
        My Recent Material Requests
      </h2>

      {error ? (
        <p className="mt-5 text-[13px] text-red-600">
          Material requests could not be loaded.
        </p>
      ) : (
        <div className="mt-4 max-h-[320px] overflow-auto">
          <table className="w-full min-w-[700px] border-collapse text-left">
            <thead className="sticky top-0 z-10 bg-[#F4F6FA]">
              <tr>
                {[
                  "Request ID",
                  "Submitted",
                  "Material",
                  "Quantity",
                  "Status",
                ].map((heading) => (
                  <th
                    key={heading}
                    scope="col"
                    className="px-4 py-3 text-[12px] font-semibold text-[var(--dark)]"
                  >
                    {heading}
                  </th>
                ))}
              </tr>
            </thead>

            <tbody>
              {requests.map((request) => (
                <tr
                  key={request.id}
                  className="border-b border-[var(--border)]"
                >
                  <td className="whitespace-nowrap px-4 py-3 text-[13px] text-[var(--dark)]">
                    {request.id}
                  </td>

                  <td className="whitespace-nowrap px-4 py-3 text-[13px] text-[var(--secondary)]">
                    {dateText(
                      request.submittedDate || request.createdAt
                    )}
                  </td>

                  <td className="px-4 py-3">
                    <p className="text-[13px] text-[var(--dark)]">
                      {request.materialName}
                    </p>

                    <p className="mt-1 text-[11px] text-[var(--secondary)]">
                      {request.materialCode}
                    </p>
                  </td>

                  <td className="whitespace-nowrap px-4 py-3 text-[13px] text-[var(--dark)]">
                    {numberText(request.quantity)} {request.unit}
                  </td>

                  <td className="px-4 py-3">
                    <span
                      className={`inline-flex whitespace-nowrap rounded-full px-3 py-1 text-[11px] font-medium ${
                        STATUS_CLASSES[request.status] ||
                        "bg-gray-100 text-gray-700"
                      }`}
                    >
                      {STATUS_LABELS[request.status] || request.status}
                    </span>
                  </td>
                </tr>
              ))}

              {requests.length === 0 && (
                <tr>
                  <td
                    colSpan={5}
                    className="px-4 py-10 text-center text-[13px] text-[var(--secondary)]"
                  >
                    You have not submitted any material requests yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function DashboardContent({ Layout, role, user }) {
  const { materials, locations } = useInventory();
  const { users } = useUsers();

  const {
    warehouseStock,
    adjustmentRequests,
    storageError,
  } = useWarehouseStock();

  const {
    requests,
    loadError: requestLoadError,
  } = useMaterialRequests();

  const isAdmin = role === "ADMIN";
  const isStore = role === "STORE_MANAGER";
  const isProduction = role === "PRODUCTION_MANAGER";

  const assignedLocation = user?.assignedLocation;

  const location = (locations ?? []).find(
    (item) => item.code === assignedLocation
  );

  const authorized =
    Boolean(user?.id) &&
    user.role === role &&
    (isAdmin || isStore || isProduction) &&
    (isAdmin || Boolean(location));

  /*
    Values are derived directly from Context on each render.
    No dummy dashboard arrays or separate dashboard state.
  */
  const stockRows = (warehouseStock ?? [])
    .filter(
      (stock) =>
        isAdmin || stock.locationCode === assignedLocation
    )
    .map((stock) => {
      const material = (materials ?? []).find(
        (item) =>
          String(item.code ?? item.materialCode) ===
          String(stock.materialCode)
      );

      const stockLocation = (locations ?? []).find(
        (item) => item.code === stock.locationCode
      );

      const quantity = Number(stock.quantity ?? 0);

      // Use the same master minimum as the Current Stock screen.
      const minimum = Number(
        material?.minimumStockLevel ??
          material?.minStockLevel ??
          material?.minimumStock ??
          stock.minimumStockLevel ??
          0
      );

      return {
        locationCode: stock.locationCode,
        locationName: stockLocation?.name ?? stock.locationCode,
        materialCode: stock.materialCode,
        materialName:
          material?.name ??
          material?.materialName ??
          stock.materialName ??
          stock.materialCode,
        unit: material?.unit || stock.unit || "",
        quantity,
        minimum,
        status:
          quantity < minimum
            ? "LOW"
            : quantity === minimum
              ? "WARNING"
              : "NORMAL",
      };
    });

  const lowStockRows = stockRows
    .filter((stock) => stock.status === "LOW")
    .sort(
      (a, b) =>
        String(a.locationCode).localeCompare(
          String(b.locationCode)
        ) ||
        String(a.materialCode).localeCompare(
          String(b.materialCode)
        )
    );

  // Count distinct materials with recorded stock at this location.
  // Zero-balance stock records are included.
  const locationMaterialCount = new Set(
    stockRows.map((stock) => stock.materialCode)
  ).size;

  const scopedRequests = (requests ?? []).filter((request) => {
    if (isAdmin) return true;

    if (request.locationCode !== assignedLocation) {
      return false;
    }

    return !isProduction || request.requestedBy === user?.id;
  });

  const pendingRequests = scopedRequests.filter(
    (request) => request.status === "PENDING"
  ).length;

  const approvedRequests = scopedRequests.filter(
    (request) => request.status === "APPROVED"
  ).length;

  const rejectedRequests = scopedRequests.filter(
    (request) => request.status === "REJECTED"
  ).length;

  const pendingAdjustments = (adjustmentRequests ?? []).filter(
    (request) =>
      request.locationCode === assignedLocation &&
      request.status === "PENDING"
  ).length;

  const recentRequests = [...scopedRequests]
    .sort(
      (a, b) =>
        String(b.createdAt || b.submittedDate || "").localeCompare(
          String(a.createdAt || a.submittedDate || "")
        ) ||
        String(b.id).localeCompare(String(a.id))
    )
    .slice(0, 5);

  const visibleLocations = isAdmin
    ? locations ?? []
    : location
      ? [location]
      : [];

  const locationSummary = visibleLocations.map((item) => {
    const rows = stockRows.filter(
      (stock) => stock.locationCode === item.code
    );

    return {
      location: `${item.code} - ${item.name}`,
      totalMaterials: new Set(
        rows.map((stock) => stock.materialCode)
      ).size,
      lowStockItems: rows.filter(
        (stock) => stock.status === "LOW"
      ).length,
    };
  });

  const stockValue = (value) => (storageError ? "-" : value);
  const requestValue = (value) => (requestLoadError ? "-" : value);

  let stats;

  if (isAdmin) {
    stats = [
      makeStat(
        "Total Materials",
        (materials ?? []).length,
        "package_2",
        "#FDE7EA",
        "#F20D24"
      ),
      makeStat(
        "Total Users",
        (users ?? []).length,
        "person",
        "#ECE9FF",
        "#6656F5"
      ),
      makeStat(
        "Storage Locations",
        (locations ?? []).length,
        "warehouse",
        "#E7EEF6",
        "#7E93AD"
      ),
      makeStat(
        "Low Stock Items",
        stockValue(lowStockRows.length),
        "warning",
        "#FFF0DC",
        "#D56A00"
      ),
    ];
  } else if (isStore) {
    stats = [
      makeStat(
        `Total Materials in ${assignedLocation}`,
        stockValue(locationMaterialCount),
        "inventory_2",
        "#FDE7EA",
        "#F20D24"
      ),
      makeStat(
        "Low Stock Items",
        stockValue(lowStockRows.length),
        "warning",
        "#FFF0DC",
        "#D56A00"
      ),
      makeStat(
        "Pending Requests",
        requestValue(pendingRequests),
        "description",
        "#ECE9FF",
        "#6656F5"
      ),
      makeStat(
        "Pending Adjustments",
        stockValue(pendingAdjustments),
        "tune",
        "#DCFCE7",
        "#16A34A"
      ),
    ];
  } else {
    stats = [
      makeStat(
        `Total Materials in ${assignedLocation}`,
        stockValue(locationMaterialCount),
        "package_2",
        "#FDE7EA",
        "#F20D24"
      ),
      makeStat(
        "Pending Requests",
        requestValue(pendingRequests),
        "description",
        "#FFF0DC",
        "#D56A00"
      ),
      makeStat(
        "Approved Requests",
        requestValue(approvedRequests),
        "check_circle",
        "#DCFCE7",
        "#16A34A"
      ),
      makeStat(
        "Rejected Requests",
        requestValue(rejectedRequests),
        "cancel",
        "#FDE7EA",
        "#F20D24"
      ),
    ];
  }

  if (!authorized) {
    return (
      <Layout>
        <div className="rounded-xl bg-white p-6 shadow-sm">
          <h1 className="text-[22px] font-semibold text-[var(--dark)]">
            Dashboard Unavailable
          </h1>

          <p className="mt-2 text-[14px] text-[var(--secondary)]">
            Please sign in with the correct account. Store and
            production managers need a valid assigned storage
            location.
          </p>
        </div>
      </Layout>
    );
  }

  return (
    <Layout>
      <div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-[34px] font-semibold text-[var(--dark)]">
              Dashboard
            </h1>

            <p className="mt-1 text-[15px] text-[var(--secondary)]">
              {isAdmin
                ? "Overview of your material stock management system."
                : `Inventory overview for ${location.name}.`}
            </p>
          </div>

          {!isAdmin && (
            <span className="rounded-lg bg-[#EAF2FE] px-4 py-2 text-[12px] font-medium text-[#315B91]">
              {assignedLocation} - {location.name}
            </span>
          )}
        </div>

        {storageError && (
          <p
            role="alert"
            className="mt-4 rounded-lg bg-red-50 p-3 text-[13px] text-red-700"
          >
            {storageError}
          </p>
        )}

        {!isAdmin && requestLoadError && (
          <p
            role="alert"
            className="mt-4 rounded-lg bg-red-50 p-3 text-[13px] text-red-700"
          >
            {requestLoadError}
          </p>
        )}

        <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {stats.map((stat) => (
            <StatCard
              key={stat.title}
              title={stat.title}
              value={stat.value}
              icon={stat.icon}
              iconBg={stat.iconBg}
              iconColor={stat.iconColor}
            />
          ))}
        </div>

        <div className="mt-5 grid grid-cols-1 gap-5 xl:grid-cols-[2fr_1.2fr]">
          <StockOverviewPanel
            rows={stockRows}
            locations={locations ?? []}
            assignedLocation={assignedLocation}
            isAdmin={isAdmin}
            error={storageError}
          />

          <LowStockPanel
            rows={lowStockRows}
            error={storageError}
          />
        </div>

        {isProduction ? (
          <RecentRequests
            requests={recentRequests}
            error={requestLoadError}
          />
        ) : (
          !storageError && (
            <StockSummaryTable data={locationSummary} />
          )
        )}
      </div>
    </Layout>
  );
}

export default function Dashboard({ Layout, role }) {
  const { loggedUser } = useUsers();

  const sessionKey = [
    loggedUser?.id,
    loggedUser?.role,
    loggedUser?.assignedLocation,
    role,
  ].join(":");

  return (
    <DashboardContent
      key={sessionKey}
      Layout={Layout}
      role={role}
      user={loggedUser}
    />
  );
}