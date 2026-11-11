import StoreManagerLayout from "../../layouts/StoreManagerLayout";
import StatCard from "../../components/StatCard";
import StockOverview from "../../components/StockOverview";
import StockSummaryTable from "../../components/StockSummaryTable";

function StoreManagerDashboard() {
  const assignedLocation = "LOC - 001";

  // TEMPORARY DUMMY DATA
  const dashboardStats = [
    {
      title: `Total Materials in ${assignedLocation}`,
      value: 50,
      icon: "inventory_2",
      iconBg: "#FDE7EA",
      iconColor: "#F20D24",
    },
    {
      title: "Low Stock Items",
      value: 8,
      icon: "warning",
      iconBg: "#FFF0DC",
      iconColor: "#D56A00",
    },
    {
      title: "Pending Requests",
      value: 6,
      icon: "description",
      iconBg: "#ECE9FF",
      iconColor: "#6656F5",
    },
    {
      title: "Pending Adjustments",
      value: 3,
      icon: "tune",
      iconBg: "#DCFCE7",
      iconColor: "#16A34A",
    },
  ];

  // TEMPORARY DUMMY DATA
  // Later, only the logged Store Manager's assigned warehouse
  // low-stock materials will come from the backend.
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
      location: "LOC - 001",
    },
    {
      name: "Zipper Black",
      quantity: "45 pcs available",
      location: "LOC - 001",
    },
  ];

  // TEMPORARY DUMMY DATA
  // Store Manager currently sees only the assigned location.
  const locationSummary = [
    {
      location: "LOC - 001",
      totalMaterials: 50,
      lowStockItems: 8,
    },
    {
      location: "LOC - 002",
      totalMaterials: 20,
      lowStockItems: 3,
    },
    
  ];

  return (
    <StoreManagerLayout>
      <div>
        {/* PAGE HEADER */}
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

          {/* LOW STOCK MATERIALS */}
          <div className="rounded-xl bg-white p-5 shadow-sm">
            <h2 className="text-[21px] font-semibold text-[var(--dark)]">
              Low Stock Materials
            </h2>

            <div className="mt-3 max-h-[300px] overflow-y-auto pr-2">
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

        {/* STOCK SUMMARY BY LOCATION */}
        <StockSummaryTable data={locationSummary} />
      </div>
    </StoreManagerLayout>
  );
}

export default StoreManagerDashboard;