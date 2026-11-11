function StockSummaryTable({ data }) {
  return (
    <div className="mt-5 rounded-xl bg-white p-5 shadow-sm">
      <h2 className="text-[21px] font-semibold text-[var(--dark)]">
        Stock Summary by Location
      </h2>

      <div className="mt-4 max-h-[300px] overflow-auto">
        <table className="w-full min-w-[600px] border-collapse text-center">

          <thead className="sticky top-0 z-10 bg-gray-100">
            <tr>
              <th className="px-4 py-3 text-[14px] font-semibold text-[var(--dark)]">
                Storage Location
              </th>

              <th className="px-4 py-3 text-[14px] font-semibold text-[var(--dark)]">
                Total Materials
              </th>

              <th className="px-4 py-3 text-[14px] font-semibold text-[var(--dark)]">
                Low Stock Items
              </th>
            </tr>
          </thead>

          <tbody>
            {data.map((item) => (
              <tr
                key={item.location}
                className="border-b border-gray-200"
              >
                <td className="px-4 py-3 text-[14px] font-semibold text-[var(--dark)]">
                  {item.location}
                </td>

                <td className="px-4 py-3 text-[14px] font-semibold text-[var(--dark)]">
                  {item.totalMaterials}
                </td>

                <td className="px-4 py-3 text-[14px] font-bold text-red-500">
                  {item.lowStockItems}
                </td>
              </tr>
            ))}
          </tbody>

        </table>
      </div>
    </div>
  );
}

export default StockSummaryTable;