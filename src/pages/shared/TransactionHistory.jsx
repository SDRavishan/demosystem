import { useMemo, useState } from "react";
import { useTransactions } from "../../context/TransactionContext";
import { useInventory } from "../../context/InventoryContext";

const TYPES = {
  STOCK_IN: {
    label: "Stock In",
    color: "text-green-600",
  },
  STOCK_OUT: {
    label: "Stock Out",
    color: "text-red-500",
  },
  ADJUSTMENT: {
    label: "Adjustment",
    color: "text-blue-600",
  },
  TRANSFER_OUT: {
    label: "Transfer Out",
    color: "text-orange-600",
  },
  TRANSFER_IN: {
    label: "Transfer In",
    color: "text-teal-600",
  },
};

const EMPTY_FILTERS = {
  fromDate: "",
  toDate: "",
  type: "ALL",
  location: "ALL",
};

const inputClass =
  "h-[45px] w-full min-w-0 rounded-lg border border-[var(--border)] bg-white px-3 text-[13px] text-[var(--dark)] outline-none focus:border-blue-500";

const labelClass = "mb-2 block text-[13px] font-medium text-[var(--dark)]";

const cellClass = "px-4 py-4 text-[12px] text-[var(--dark)]";

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }

  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(0);

  date.setFullYear(year, month - 1, day);

  return (
    date.getFullYear() === year &&
    date.getMonth() === month - 1 &&
    date.getDate() === day
  );
}

function TransactionHistory({ Layout, assignedLocation = null }) {
  const { transactions, historyLoading, historyError, refreshTransactions } =
    useTransactions();
  const { locations: activeLocations, allLocations } = useInventory();
  const locations = assignedLocation === null ? allLocations : activeLocations;

  const [filters, setFilters] = useState({
    ...EMPTY_FILTERS,
  });

  const [appliedFilters, setAppliedFilters] = useState({
    ...EMPTY_FILTERS,
  });

  const [error, setError] = useState("");
  const [page, setPage] = useState(1);

  const assignedLocationName =
    (locations ?? []).find((location) => location.code === assignedLocation)
      ?.name ||
    assignedLocation ||
    "";

  function handleChange(event) {
    const { name, value } = event.target;

    setFilters((previous) => ({
      ...previous,
      [name]: value,
    }));

    setError("");
  }

  function handleSearch(event) {
    event.preventDefault();

    if (
      (filters.fromDate && !validDate(filters.fromDate)) ||
      (filters.toDate && !validDate(filters.toDate))
    ) {
      setError("Select valid dates.");
      return;
    }

    if (
      filters.fromDate &&
      filters.toDate &&
      filters.fromDate > filters.toDate
    ) {
      setError("From Date cannot be later than To Date.");
      return;
    }

    setAppliedFilters({ ...filters });
    setPage(1);
    setError("");
  }

  function handleClearFilters() {
    setFilters({ ...EMPTY_FILTERS });
    setAppliedFilters({ ...EMPTY_FILTERS });
    setPage(1);
    setError("");
  }

  const filteredTransactions = useMemo(() => {
    return (transactions ?? [])
      .filter((transaction) => {
        // Store Managers can only see their assigned location.*
        if (
          assignedLocation !== null &&
          transaction.locationCode !== assignedLocation
        ) {
          return false;
        }

        if (
          appliedFilters.fromDate &&
          transaction.date < appliedFilters.fromDate
        ) {
          return false;
        }

        if (appliedFilters.toDate && transaction.date > appliedFilters.toDate) {
          return false;
        }

        if (
          appliedFilters.type !== "ALL" &&
          transaction.type !== appliedFilters.type
        ) {
          return false;
        }

        // Admin location filter.*
        if (
          assignedLocation === null &&
          appliedFilters.location !== "ALL" &&
          transaction.locationCode !== appliedFilters.location
        ) {
          return false;
        }

        return true;
      })
      .sort((a, b) => b.date.localeCompare(a.date) || b.sequence - a.sequence);
  }, [transactions, assignedLocation, appliedFilters]);

  const pages = Math.max(1, Math.ceil(filteredTransactions.length / 50));
  const currentPage = Math.min(page, pages);
  const pageRows = filteredTransactions.slice(
    (currentPage - 1) * 50,
    currentPage * 50,
  );
  return (
    <Layout>
      <div className="w-full pb-8">
        <h1 className="text-[32px] font-semibold text-[var(--dark)]">
          Transaction History
        </h1>

        <p className="mt-1 text-[14px] text-[var(--secondary)]">
          View stock in, stock out, adjustments and stock transfers.
        </p>

        {historyLoading && (
          <p role="status" className="mt-4 text-sm text-[var(--secondary)]">
            Loading transaction history…
          </p>
        )}
        {historyError && (
          <div
            role="alert"
            className="mt-5 rounded-lg bg-red-50 p-4 text-sm text-red-700"
          >
            <p>{historyError} Previously loaded history may be out of date.</p>
            <button
              type="button"
              onClick={refreshTransactions}
              className="mt-3 rounded-lg bg-blue-600 px-4 py-2 text-white"
            >
              Retry
            </button>
          </div>
        )}
        {/* Filters */}
        <form
          onSubmit={handleSearch}
          className="mt-6 rounded-xl border border-[var(--border)] bg-white p-4 shadow-sm sm:p-5"
        >
          <div className="grid grid-cols-1 items-end gap-4 sm:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,0.85fr)_auto]">
            <div className="min-w-0">
              <label htmlFor="history-from" className={labelClass}>
                From Date
              </label>

              <input
                id="history-from"
                name="fromDate"
                type="date"
                value={filters.fromDate}
                onChange={handleChange}
                className={inputClass}
              />
            </div>

            <div className="min-w-0">
              <label htmlFor="history-to" className={labelClass}>
                To Date
              </label>

              <input
                id="history-to"
                name="toDate"
                type="date"
                value={filters.toDate}
                onChange={handleChange}
                className={inputClass}
              />
            </div>

            <div className="min-w-0">
              <label htmlFor="history-type" className={labelClass}>
                Transaction Type
              </label>

              <select
                id="history-type"
                name="type"
                value={filters.type}
                onChange={handleChange}
                className={inputClass}
              >
                <option value="ALL">All Types</option>

                {Object.entries(TYPES).map(([value, detail]) => (
                  <option key={value} value={value}>
                    {detail.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="min-w-0">
              <label htmlFor="history-location" className={labelClass}>
                Storage Location
              </label>

              {assignedLocation !== null ? (
                <input
                  id="history-location"
                  type="text"
                  value={assignedLocationName}
                  readOnly
                  title={assignedLocationName}
                  className={`${inputClass} !bg-[#F3F6FA]`}
                />
              ) : (
                <select
                  id="history-location"
                  name="location"
                  value={filters.location}
                  onChange={handleChange}
                  className={inputClass}
                >
                  <option value="ALL">All Locations</option>

                  {(locations ?? []).map((location) => (
                    <option key={location.code} value={location.code}>
                      {location.code} - {location.name}
                    </option>
                  ))}
                </select>
              )}
            </div>

            {/* Both buttons stay together on the same row. */}
            <div className="flex items-center gap-3 sm:col-span-2 sm:justify-end xl:col-span-1">
              <button
                type="submit"
                className="h-[45px] flex-1 whitespace-nowrap rounded-lg bg-[#2563EB] px-5 text-[13px] font-semibold text-white transition-colors hover:bg-[#1D4ED8] sm:flex-none"
              >
                Search
              </button>

              <button
                type="button"
                onClick={handleClearFilters}
                className="h-[45px] flex-1 whitespace-nowrap rounded-lg border border-[var(--border)] bg-[#EAF2FE] px-4 text-[13px] font-medium text-[#315B91] no-underline transition-colors hover:bg-[#DCE9FC] sm:flex-none"
              >
                Clear Filters
              </button>
            </div>
          </div>

          {error && (
            <p role="alert" className="mt-3 text-[13px] text-red-600">
              {error}
            </p>
          )}
        </form>

        {/* Transaction list */}
        <section className="mt-5 rounded-xl border border-[var(--border)] bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-[21px] font-semibold text-[var(--dark)]">
              Transaction List
            </h2>

            <span className="text-[13px] text-[var(--secondary)]">
              {filteredTransactions.length}{" "}
              {filteredTransactions.length === 1 ? "Record" : "Records"}
            </span>
          </div>

          <div className="mt-5 max-h-[540px] overflow-auto">
            <table className="w-full min-w-[900px] border-collapse text-left">
              <thead className="sticky top-0 z-10 bg-[#F4F6FA]">
                <tr>
                  {[
                    "Transaction No.",
                    "Date",
                    "Type",
                    "Material Code",
                    "Material Name",
                    "Location",
                    "Quantity",
                    "Unit",
                  ].map((heading) => (
                    <th
                      key={heading}
                      scope="col"
                      className="whitespace-nowrap px-4 py-4 text-[12px] font-semibold text-[var(--dark)]"
                    >
                      {heading}
                    </th>
                  ))}
                </tr>
              </thead>

              <tbody>
                {pageRows.map((transaction) => (
                  <tr
                    key={transaction.id}
                    className="border-b border-[var(--border)] hover:bg-[#F8FAFD]"
                  >
                    <td
                      className={`${cellClass} whitespace-nowrap font-medium`}
                    >
                      {transaction.id}
                    </td>

                    <td className="whitespace-nowrap px-4 py-4 text-[12px] text-[var(--secondary)]">
                      {transaction.date.replaceAll("-", "/")}
                    </td>

                    <td
                      className={`whitespace-nowrap px-4 py-4 text-[12px] font-medium ${
                        TYPES[transaction.type]?.color || "text-[var(--dark)]"
                      }`}
                    >
                      {TYPES[transaction.type]?.label || transaction.type}
                    </td>

                    <td className={cellClass}>{transaction.materialCode}</td>

                    <td className={cellClass}>{transaction.materialName}</td>

                    <td className={cellClass}>{transaction.locationCode}</td>

                    <td
                      className={`${cellClass} ${transaction.type === "ADJUSTMENT" ? (transaction.adjustmentDirection === "DECREASE" ? "!text-red-600" : "!text-green-600") : ""}`}
                    >
                      {transaction.type === "ADJUSTMENT"
                        ? transaction.adjustmentDirection === "DECREASE"
                          ? "−"
                          : "+"
                        : ""}
                      {transaction.quantity}
                    </td>

                    <td className={cellClass}>{transaction.unit}</td>
                  </tr>
                ))}

                {filteredTransactions.length === 0 && (
                  <tr>
                    <td
                      colSpan={8}
                      className="px-4 py-14 text-center text-[14px] text-[var(--secondary)]"
                    >
                      {historyLoading
                        ? "Loading history…"
                        : historyError
                          ? "History could not be loaded. Use Retry above."
                          : "No transactions found for the selected filters."}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-[13px] text-[var(--secondary)]">
            <p>
              Page {currentPage} of {pages} · {filteredTransactions.length}{" "}
              matching records
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={currentPage === 1}
                onClick={() => setPage(currentPage - 1)}
                className="rounded-lg border border-[var(--border)] bg-[#EAF2FE] px-4 py-2 disabled:opacity-40"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={currentPage === pages}
                onClick={() => setPage(currentPage + 1)}
                className="rounded-lg border border-[var(--border)] bg-[#EAF2FE] px-4 py-2 disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>
        </section>
      </div>
    </Layout>
  );
}

export default TransactionHistory;
