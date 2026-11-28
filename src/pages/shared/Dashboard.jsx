import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useUsers } from "../../context/UserContext";
import { api } from "../../services/api";
import DashboardStockChart from "../../components/DashboardStockChart";

const roles = ["ADMIN", "STORE_MANAGER", "PRODUCTION_MANAGER"];
const prefixes = {
  ADMIN: "/admin",
  STORE_MANAGER: "/store",
  PRODUCTION_MANAGER: "/production",
};
const changes = [
  "inventory:stock-changed",
  "inventory:materials-changed",
  "inventory:categories-changed",
  "inventory:locations-changed",
  "inventory:users-changed",
  "inventory:material-requests-changed",
  "inventory:stock-adjustments-changed",
  "inventory:stock-transfers-changed",
];
const broadcasts = [
  "sumithra-stock-changed",
  "sumithra-material-requests-changed",
  "sumithra-stock-adjustments-changed",
  "sumithra-stock-transfers-changed",
];
const panel = "rounded-xl border border-[var(--border)] bg-white p-5 shadow-sm";
const number = (value) =>
  new Intl.NumberFormat("en-GB", { maximumFractionDigits: 3 }).format(value);
const stamp = (value) =>
  new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Colombo",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
const day = (value) => (value ? value.split("-").reverse().join("/") : "-");

function cardsFor(role, location) {
  if (role === "ADMIN")
    return [
      [
        "totalMaterials",
        "Total Materials",
        "package_2",
        "#FDE7EA",
        "#F20D24",
        "Material catalog across all locations",
      ],
      [
        "totalUsers",
        "Total Users",
        "person",
        "#ECE9FF",
        "#6656F5",
        "All user accounts",
      ],
      [
        "totalLocations",
        "Storage Locations",
        "warehouse",
        "#E7EEF6",
        "#7E93AD",
        "Active and inactive locations",
      ],
      [
        "lowStockItems",
        "Low Stock Items",
        "warning",
        "#FFF0DC",
        "#D56A00",
        "Across all storage locations",
      ],
    ];
  const materials = [
    "totalMaterials",
    `Total Materials in ${location}`,
    "inventory_2",
    "#FDE7EA",
    "#F20D24",
    "Materials with a current stock record",
  ];
  if (role === "STORE_MANAGER")
    return [
      materials,
      [
        "lowStockItems",
        "Low Stock Items",
        "warning",
        "#FFF0DC",
        "#D56A00",
        "Quantity below minimum",
      ],
      [
        "pendingRequests",
        "Pending Requests",
        "description",
        "#ECE9FF",
        "#6656F5",
        "Incoming requests at your location",
      ],
      [
        "pendingAdjustments",
        "Pending Adjustments",
        "tune",
        "#DCFCE7",
        "#16A34A",
        "Your requests awaiting review",
      ],
    ];
  return [
    materials,
    [
      "pendingRequests",
      "Pending Requests",
      "description",
      "#FFF0DC",
      "#D56A00",
      "Your material requests",
    ],
    [
      "approvedRequests",
      "Approved Requests",
      "check_circle",
      "#DCFCE7",
      "#16A34A",
      "Your material requests",
    ],
    [
      "rejectedRequests",
      "Rejected Requests",
      "cancel",
      "#FDE7EA",
      "#F20D24",
      "Your material requests",
    ],
  ];
}
function Empty({ children }) {
  return (
    <div className="flex min-h-[250px] items-center justify-center rounded-lg bg-[#FAFCFF] px-5 text-center text-[15px] text-[var(--secondary)]">
      {children}
    </div>
  );
}
function DashboardSession({ Layout, role, user }) {
  const isAdmin = role === "ADMIN",
    prefix = prefixes[role];
  const [location, setLocation] = useState(
    isAdmin ? "ALL" : user?.assignedLocation || "",
  );
  const [data, setData] = useState(null),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true);
  const reload = useRef(() => {});
  const authorized =
    Boolean(user?.id) &&
    user.role === role &&
    roles.includes(role) &&
    (isAdmin || Boolean(user.assignedLocation));
  const scope = isAdmin ? location : user?.assignedLocation;
  const current =
    data?.role === role && (isAdmin || data?.scope.locationCode === scope)
      ? data
      : null;
  const chartOverview =
    current?.scope.locationCode === scope ? current.stockOverview : null;
  useEffect(() => {
    if (!authorized) return;
    let alive = true,
      pendingRefresh = false,
      inFlight = false,
      controller = null;
    let timeout = null,
      debounced = null;
    async function refresh() {
      if (!alive || document.visibilityState === "hidden") return;
      if (inFlight) {
        pendingRefresh = true;
        return;
      }
      inFlight = true;
      controller = new AbortController();
      let timedOut = false;
      timeout = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, 20000);
      setLoading(true);
      try {
        const result = await api(
          `/dashboard?location=${encodeURIComponent(scope)}`,
          { signal: controller.signal },
        );
        if (alive) {
          if (
            result.dashboard?.role !== role ||
            result.dashboard?.scope.locationCode !== scope
          )
            throw new Error("Dashboard scope changed. Refresh your session.");
          setData(result.dashboard);
          setError("");
        }
      } catch (err) {
        if (alive && (err.name !== "AbortError" || timedOut)) {
          if ([401, 403, 404].includes(err.status)) setData(null);
          setError(
            timedOut
              ? "Dashboard request timed out. Please retry."
              : err.message || "Dashboard data could not be loaded.",
          );
        }
      } finally {
        clearTimeout(timeout);
        inFlight = false;
        if (alive) {
          setLoading(false);
          if (pendingRefresh) {
            pendingRefresh = false;
            clearTimeout(debounced);
            debounced = setTimeout(refresh, 100);
          }
        }
      }
    }
    function changed() {
      clearTimeout(debounced);
      debounced = setTimeout(refresh, 100);
    }
    reload.current = refresh;
    const startup = setTimeout(refresh, 0),
      timer = setInterval(refresh, 60000);
    window.addEventListener("focus", changed);
    window.addEventListener("online", changed);
    document.addEventListener("visibilitychange", changed);
    changes.forEach((name) => window.addEventListener(name, changed));
    const channels = [];
    if (typeof BroadcastChannel !== "undefined") {
      for (const name of broadcasts) {
        const channel = new BroadcastChannel(name);
        channel.onmessage = changed;
        channels.push(channel);
      }
    }
    return () => {
      alive = false;
      controller?.abort();
      clearTimeout(startup);
      clearTimeout(timeout);
      clearTimeout(debounced);
      clearInterval(timer);
      reload.current = () => {};
      window.removeEventListener("focus", changed);
      window.removeEventListener("online", changed);
      document.removeEventListener("visibilitychange", changed);
      changes.forEach((name) => window.removeEventListener(name, changed));
      channels.forEach((channel) => channel.close());
    };
  }, [authorized, role, scope]);
  if (!authorized)
    return (
      <Layout>
        <div className={panel}>
          <h1 className="text-[24px] font-semibold text-[var(--dark)]">
            Dashboard Unavailable
          </h1>
          <p className="mt-2 text-[15px] text-[var(--secondary)]">
            Sign in with the correct role. Managers must have an active assigned
            storage location.
          </p>
        </div>
      </Layout>
    );
  const locations = data?.role === role ? data.locations : [];
  return (
    <Layout>
      <div className="pb-6 text-[var(--dark)]">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-[34px] font-semibold">Dashboard</h1>
            <p className="mt-1 text-[15px] text-[var(--secondary)]">
              {isAdmin
                ? "Overview of your material stock management system."
                : `Inventory overview for ${current?.scope.locationName || user.locationName || user.assignedLocation}.`}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {!isAdmin && (
              <span className="rounded-lg bg-[#EAF2FE] px-4 py-2 text-[14px] text-[#315B91]">
                {user.assignedLocation}
                {current ? ` - ${current.scope.locationName}` : ""}
              </span>
            )}
            <button
              type="button"
              onClick={() => reload.current()}
              disabled={loading}
              className="flex h-[42px] items-center gap-2 rounded-lg border border-[var(--border)] bg-white px-4 text-[14px] text-[#315B91] disabled:opacity-50"
            >
              <span
                className="material-symbols-outlined text-[18px]"
                aria-hidden="true"
              >
                refresh
              </span>
              {loading ? "Updating…" : "Refresh"}
            </button>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[14px] text-[var(--secondary)]">
          <span>
            {current
              ? `Updated: ${stamp(current.generatedAt)} (Sri Lanka)`
              : "Loading inventory overview…"}
          </span>
          <span>Refreshes every 60 seconds while this page is visible.</span>
        </div>
        {error && (
          <div
            role="alert"
            className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-100 bg-red-50 px-4 py-3 text-[14px] text-red-700"
          >
            <div>
              <p>{error}</p>
              {current && (
                <p className="mt-1">
                  Showing the last successful update from{" "}
                  {stamp(current.generatedAt)}.
                </p>
              )}
            </div>
            <button
              type="button"
              disabled={loading}
              onClick={() => reload.current()}
              className="rounded-md bg-white px-3 py-2 font-medium disabled:opacity-50"
            >
              Retry
            </button>
          </div>
        )}
        <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {cardsFor(role, user.assignedLocation).map(
            ([key, title, icon, bg, color, note]) => (
              <div
                key={key}
                className={`${panel} flex min-h-[135px] items-center gap-4`}
              >
                <div
                  className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl"
                  style={{ backgroundColor: bg }}
                >
                  <span
                    className="material-symbols-outlined text-[32px]"
                    style={{ color }}
                    aria-hidden="true"
                  >
                    {icon}
                  </span>
                </div>
                <div>
                  <p className="text-[15px] font-medium">{title}</p>
                  <p data-stat={key} className="mt-1 text-[32px] font-bold">
                    {current ? number(current.stats[key]) : "—"}
                  </p>
                  <p className="mt-1 text-[13px] leading-4 text-[var(--secondary)]">
                    {note}
                  </p>
                </div>
              </div>
            ),
          )}
        </div>
        {isAdmin && current && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-100 bg-[#EAF2FE] px-4 py-3 text-[14px] text-[#315B91]">
            <span>
              <strong>{number(current.stats.pendingAdjustments)}</strong>{" "}
              pending adjustment requests across all locations.
            </span>
            <Link
              to="/admin/adjustments"
              className="font-semibold hover:underline"
            >
              Review Requests
            </Link>
          </div>
        )}
        <div className="mt-5 grid grid-cols-1 gap-5 xl:grid-cols-[2fr_1.2fr]">
          <section className={`${panel} min-w-0`}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-[21px] font-semibold">Stock Overview</h2>
                <p className="mt-1 text-[14px] text-[var(--secondary)]">
                  Current stock records by status
                </p>
              </div>
              {isAdmin ? (
                <div>
                  <label
                    htmlFor="dashboard-location"
                    className="mb-1 block text-[14px] text-[var(--secondary)]"
                  >
                    Chart location
                  </label>
                  <select
                    id="dashboard-location"
                    value={location}
                    onChange={(event) => setLocation(event.target.value)}
                    className="h-[42px] min-w-[190px] rounded-lg border border-[var(--border)] bg-white px-3 text-[14px]"
                  >
                    <option value="ALL">All Locations</option>
                    {locations.map((item) => (
                      <option key={item.code} value={item.code}>
                        {item.code} - {item.name}
                        {item.isActive ? "" : " (Inactive)"}
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <span className="rounded-lg bg-[#EAF2FE] px-3 py-2 text-[14px] text-[#315B91]">
                  {scope}
                </span>
              )}
            </div>
            <div className="mt-5">
              {!chartOverview ? (
                <Empty>
                  {error
                    ? "Dashboard data is unavailable. Use Retry above."
                    : "Loading stock overview…"}
                </Empty>
              ) : chartOverview.totalRecords === 0 ? (
                <Empty>No stock records found for this location scope.</Empty>
              ) : (
                <DashboardStockChart overview={chartOverview} />
              )}
            </div>
            {chartOverview && (
              <div className="mt-4 grid grid-cols-3 gap-2 border-t border-[var(--border)] pt-4 text-center text-[14px]">
                <div>
                  <p className="font-bold text-green-700">Normal</p>
                  <p className="mt-1 text-[22px] font-bold">
                    {number(chartOverview.normal)}
                  </p>
                </div>
                <div>
                  <p className="font-bold text-amber-600">Warning</p>
                  <p className="mt-1 text-[22px] font-bold">
                    {number(chartOverview.warning)}
                  </p>
                </div>
                <div>
                  <p className="font-bold text-red-600">Low Stock</p>
                  <p className="mt-1 text-[22px] font-bold">
                    {number(chartOverview.low)}
                  </p>
                </div>
              </div>
            )}
            <p className="mt-3 text-[13px] text-[var(--secondary)]">
              Each bar counts material/location stock records. Quantities in
              different units are not added together.
            </p>
          </section>
          <section className={`${panel} min-w-0`}>
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-[21px] font-semibold">Low Stock Materials</h2>
              <span className="rounded-full bg-red-50 px-3 py-1 text-[14px] text-red-600">
                {current ? number(current.lowStock.total) : "—"}
              </span>
            </div>
            <div className="mt-3 max-h-[330px] overflow-y-auto pr-1">
              {!current ? (
                <Empty>
                  {error
                    ? "Dashboard data is unavailable. Use Retry above."
                    : "Loading low-stock materials…"}
                </Empty>
              ) : current.lowStock.total === 0 ? (
                <Empty>No low-stock materials in this location scope.</Empty>
              ) : (
                current.lowStock.items.map((item, index) => (
                  <div key={`${item.locationCode}:${item.materialCode}`}>
                    {(index === 0 ||
                      current.lowStock.items[index - 1].locationCode !==
                        item.locationCode) && (
                      <h3 className="mt-3 rounded-lg bg-[#F0F5FC] px-3 py-2 text-[14px] font-semibold text-[#315B91]">
                        {item.locationCode} - {item.locationName}
                      </h3>
                    )}
                    <div className="flex items-start justify-between gap-3 border-b border-[var(--border)] py-3">
                      <div className="min-w-0">
                        <p className="break-words text-[15px] font-medium">
                          {item.materialName}
                        </p>
                        <p className="mt-1 text-[14px] text-[var(--secondary)]">
                          {item.materialCode} ·{" "}
                          <span className="font-semibold text-[var(--dark)]">
                            {number(item.quantity)} {item.unit}
                          </span>{" "}
                          available
                        </p>
                        <p className="mt-1 text-[14px] text-[var(--secondary)]">
                          Minimum:{" "}
                          <span className="font-semibold text-[var(--dark)]">
                            {number(item.minimumStock)} {item.unit}
                          </span>
                        </p>
                      </div>
                      <span className="shrink-0 rounded-full bg-red-50 px-3 py-1 text-[13px] font-medium text-red-600">
                        Low
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
            {current && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-3 text-[14px]">
                <span className="text-[var(--secondary)]">
                  {number(current.lowStock.total)} low-stock records
                  {isAdmin ? " across all locations" : " at your location"}.
                </span>
                <Link
                  to={`${prefix}/current-stock`}
                  className="font-medium text-[#2563EB] hover:underline"
                >
                  View Current Stock
                </Link>
              </div>
            )}
          </section>
        </div>
        {role === "PRODUCTION_MANAGER" ? (
          <section className={`${panel} mt-5`}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-[21px] font-semibold">
                My Recent Material Requests
              </h2>
              <Link
                to="/production/request-materials"
                className="text-[14px] font-medium text-[#2563EB] hover:underline"
              >
                View All Requests
              </Link>
            </div>
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[760px] text-left text-[14px]">
                <thead className="bg-[#F4F6FA]">
                  <tr>
                    {[
                      "Request ID",
                      "Submitted",
                      "Material",
                      "Quantity",
                      "Required By",
                      "Status",
                    ].map((title) => (
                      <th
                        key={title}
                        scope="col"
                        className="px-4 py-3 font-semibold"
                      >
                        {title}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {current?.recentRequests.map((item) => (
                    <tr
                      key={item.id}
                      className="border-b border-[var(--border)]"
                    >
                      <td className="px-4 py-3">{item.id}</td>
                      <td className="whitespace-nowrap px-4 py-3">
                        {day(item.submittedDate)}
                      </td>
                      <td className="px-4 py-3">
                        <p>{item.materialName}</p>
                        <p className="mt-1 text-[13px] text-[var(--secondary)]">
                          {item.materialCode}
                        </p>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        {number(item.quantity)} {item.unit}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        {day(item.requiredDate)}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`rounded-full px-3 py-1 text-[13px] ${item.status === "APPROVED" ? "bg-green-50 text-green-700" : item.status === "REJECTED" ? "bg-red-50 text-red-600" : "bg-amber-50 text-amber-700"}`}
                        >
                          {
                            {
                              APPROVED: "Approved",
                              REJECTED: "Rejected",
                              PENDING: "Pending",
                            }[item.status]
                          }
                        </span>
                      </td>
                    </tr>
                  ))}
                  {(!current || current.recentRequests.length === 0) && (
                    <tr>
                      <td
                        colSpan={6}
                        className="px-4 py-10 text-center text-[var(--secondary)]"
                      >
                        {current
                          ? "No material requests submitted yet."
                          : error
                            ? "Request summary is unavailable."
                            : "Loading your requests…"}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        ) : (
          <section className={`${panel} mt-5`}>
            <h2 className="text-[21px] font-semibold">
              Stock Summary by Location
            </h2>
            <p className="mt-1 text-[14px] text-[var(--secondary)]">
              {isAdmin
                ? "Current stock across all storage locations."
                : "Current stock at your assigned location."}
            </p>
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[700px] text-left text-[14px]">
                <thead className="bg-[#F4F6FA]">
                  <tr>
                    {[
                      "Storage Location",
                      "Materials",
                      "Normal",
                      "Warning",
                      "Low Stock",
                    ].map((title) => (
                      <th
                        key={title}
                        scope="col"
                        className="px-4 py-3 font-semibold"
                      >
                        {title}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {current?.locationSummary.map((item) => (
                    <tr
                      key={item.locationCode}
                      className="border-b border-[var(--border)]"
                    >
                      <td className="px-4 py-3">
                        {item.locationCode} - {item.locationName}
                        {!item.isActive && (
                          <span className="ml-2 text-[13px] text-[var(--secondary)]">
                            (Inactive)
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-[16px] font-bold tabular-nums">
                        {number(item.totalMaterials)}
                      </td>
                      <td className="px-4 py-3 text-[16px] font-bold tabular-nums text-green-700">
                        {number(item.normalStock)}
                      </td>
                      <td className="px-4 py-3 text-[16px] font-bold tabular-nums text-amber-600">
                        {number(item.warningStock)}
                      </td>
                      <td className="px-4 py-3 text-[16px] font-bold tabular-nums text-red-600">
                        {number(item.lowStockItems)}
                      </td>
                    </tr>
                  ))}
                  {(!current || current.locationSummary.length === 0) && (
                    <tr>
                      <td
                        colSpan={5}
                        className="px-4 py-10 text-center text-[var(--secondary)]"
                      >
                        {current
                          ? "No storage locations found."
                          : error
                            ? "Location summary is unavailable."
                            : "Loading location summary…"}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </div>
    </Layout>
  );
}
export default function Dashboard({ Layout, role }) {
  const { loggedUser } = useUsers();
  const scope = [
    loggedUser?.id,
    loggedUser?.role,
    loggedUser?.assignedLocation,
    role,
  ].join(":");
  return (
    <DashboardSession
      key={scope}
      Layout={Layout}
      role={role}
      user={loggedUser}
    />
  );
}