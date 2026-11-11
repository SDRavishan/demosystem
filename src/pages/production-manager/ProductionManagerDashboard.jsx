import ProductionManagerLayout from "../../layouts/ProductionManagerLayout";
import StatCard from "../../components/StatCard";
import StockOverview from "../../components/StockOverview";


function ProductionManagerDashboard() {
  const dashboardStats = [
    {
      title: "Total Materials",
      value: 125,
      icon: "package_2",
      iconBg: "#FDE7EA",
      iconColor: "#F20D24",
    },
    {
      title: "Pending Requests",
      value: 3,
      icon: "description",
      iconBg: "#FFF0DC",
      iconColor: "#D56A00",
    },
    {
      title: "Approved Requests",
      value: 8,
      icon: "check_circle",
      iconBg: "#DCFCE7",
      iconColor: "#16A34A",
    },
    {
      title: "Rejected Requests",
      value: 1,
      icon: "cancel",
      iconBg: "#FDE7EA",
      iconColor: "#F20D24",
    },
  ];

  const lowStockMaterials = [
    {
      name: "Cotton Fabric",
      quantity: "120 m available",
      location: "LOC - 001",
    },
    {
      name: "Black Thread",
      quantity: "30 rolls available",
      location: "LOC - 001",
    },
    {
      name: "Button Type A",
      quantity: "200 pcs available",
      location: "LOC - 003",
    },
    {
      name: "Zipper Black",
      quantity: "45 pcs available",
      location: "LOC - 004",
    },
  ];

  const recentRequests = [
    {
      id: "REQ - 001",
      date: "2026 / 08 / 26",
      material: "Cotton Fabric",
      quantity: "100 m",
      status: "Pending",
    },
    {
      id: "REQ - 002",
      date: "2026 / 08 / 26",
      material: "Black Thread",
      quantity: "20 rolls",
      status: "Approved",
    },
    {
      id: "REQ - 003",
      date: "2026 / 08 / 28",
      material: "White Thread",
      quantity: "10 rolls",
      status: "Pending",
    },
    {
      id: "REQ - 004",
      date: "2026 / 08 / 29",
      material: "Button Type B",
      quantity: "50 pcs",
      status: "Rejected",
    },
  ];

  const statusColor = (status) => {
    if (status === "Approved") {
      return "text-green-600";
    }

    if (status === "Rejected") {
      return "text-red-500";
    }

    return "text-orange-500";
  };

  return (
    <ProductionManagerLayout>
      <div>
        <h1 className="text-[34px] font-semibold text-[var(--dark)]">
          Dashboard
        </h1>

        <p className="mt-1 text-[15px] text-[var(--secondary)]">
          Overview of your material stock management system.
        </p>

        {/* STAT CARDS */}
        <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {dashboardStats.map((stat) => (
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

        {/* MIDDLE SECTION */}
        <div className="mt-5 grid grid-cols-1 gap-5 xl:grid-cols-[2fr_1.2fr]">
          {/* STOCK OVERVIEW */}
          <StockOverview />

          {/* LOW STOCK */}
          <div className="rounded-xl bg-white p-5 shadow-sm">
            <h2 className="text-[21px] font-semibold text-[var(--dark)]">
              Low Stock Materials
            </h2>

            <div className="mt-3 max-h-[280px] overflow-y-auto pr-2">
              {lowStockMaterials.map((item) => (
                <div
                  key={`${item.name}-${item.location}`}
                  className="flex items-center justify-between border-b border-gray-200 py-3"
                >
                  <div>
                    <p className="font-medium text-[var(--dark)]">
                      {item.name}
                    </p>

                    <p className="text-[13px] text-[var(--secondary)]">
                      {item.quantity}
                    </p>

                    <p className="text-[13px] text-[var(--secondary)]">
                      {item.location}
                    </p>
                  </div>

                  <span className="rounded-full bg-orange-100 px-4 py-1 text-[13px] font-medium text-orange-600">
                    Low
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* RECENT REQUESTS */}
        <div className="mt-5 rounded-xl bg-white p-4 shadow-sm">
          <h2 className="text-[21px] font-semibold text-[var(--dark)]">
            My Recent Material Requests
          </h2>

          <div className="mt-4 max-h-[300px] overflow-auto">
            <table className="w-full min-w-[700px] border-collapse text-center">
              <thead className="sticky top-0 z-10 bg-gray-100">
                <tr>
                  <th className="px-4 py-3 font-semibold text-[var(--dark)]">
                    Request ID
                  </th>

                  <th className="px-4 py-3 font-semibold text-[var(--dark)]">
                    Date
                  </th>

                  <th className="px-4 py-3 font-semibold text-[var(--dark)]">
                    Materials
                  </th>

                  <th className="px-4 py-3 font-semibold text-[var(--dark)]">
                    Quantity
                  </th>

                  <th className="px-4 py-3 font-semibold text-[var(--dark)]">
                    Status
                  </th>
                </tr>
              </thead>

              <tbody>
                {recentRequests.map((request) => (
                  <tr
                    key={request.id}
                    className="border-b border-gray-200"
                  >
                    <td className="px-4 py-3 text-[14px] font-medium text-[var(--secondary)]">
                      {request.id}
                    </td>

                    <td className="px-4 py-3 text-[14px] font-medium text-[var(--secondary)]">
                      {request.date}
                    </td>

                    <td className="px-4 py-3 text-[14px] font-medium text-[var(--secondary)]">
                      {request.material}
                    </td>

                    <td className="px-4 py-3 text-[14px] font-medium text-[var(--secondary)]">
                      {request.quantity}
                    </td>

                    <td
                      className={`px-4 py-3 text-[14px] font-medium ${statusColor(
                        request.status
                      )}`}
                    >
                      {request.status}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </ProductionManagerLayout>
  );
}

export default ProductionManagerDashboard;