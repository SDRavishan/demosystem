import { useInventory } from "../context/InventoryContext";
function StockOverview() {
  const { locations } = useInventory();
  return (
    <div className="rounded-xl bg-white p-5 shadow-sm">

      <div className="flex flex-wrap items-center justify-between gap-3">

        <h2 className="text-[21px] font-semibold text-[var(--dark)]">
          Stock Overview
        </h2>

        <div className="flex gap-3">

          {/* LOCATION SELECTOR */}
          <select
  className="rounded-md border border-[var(--border)] bg-white px-3 py-2 text-[13px] text-[var(--secondary)] outline-none"
  defaultValue=""
>
  <option value="" disabled>
    Location
  </option>

  {locations.map((item) => (
    <option key={item.code} value={item.code}>
      {item.code} - {item.name}
    </option>
  ))}
</select>


          {/* PERIOD SELECTOR */}
          <select
            className="
              rounded-md
              border border-[var(--border)]
              bg-white
              px-3 py-2
              text-[13px]
              text-[var(--secondary)]
              outline-none
            "
            defaultValue="6-months"
          >
            <option value="3-months">
              Last 3 Months
            </option>

            <option value="6-months">
              Last 6 Months
            </option>

            <option value="12-months">
              Last 12 Months
            </option>
          </select>

        </div>

      </div>


      {/* CHART */}
      <div className="mt-5 flex h-[300px] items-center justify-center rounded-lg bg-gray-50">

        <p className="text-[var(--secondary)]">
          Stock chart will be added here
        </p>

      </div>

    </div>
  );
}

export default StockOverview;