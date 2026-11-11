import AdminLayout from "../../layouts/AdminLayout";
import StatCard from "../../components/StatCard";
import StockOverview from "../../components/StockOverview";
import StockSummaryTable from "../../components/StockSummaryTable";
import { useInventory } from "../../context/InventoryContext";
import { useUsers } from "../../context/UserContext";


function AdminDashboard() {
  const { materials, locations } = useInventory();
  const { users } = useUsers();
  const dashboardStats = [
    {
      title: "Total Materials",
      value: materials.length,
      icon: "package_2",
      iconBg: "#FDE7EA",
      iconColor: "#F20D24",
    },
    {
      title: "Total Users",
      value: users.length,
      icon: "person",
      iconBg: "#ECE9FF",
      iconColor: "#6656F5",
    },
    {
  title: "Storage Locations",
  value: locations.length,
  icon: "warehouse",
  iconBg: "#E7EEF6",
  iconColor: "#7E93AD",
},
    {
      title: "Low Stock Items",
      value: 8,
      icon: "warning",
      iconBg: "#FFF0DC",
      iconColor: "#D56A00",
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

  // TEMPORARY STOCK COUNTS
const stockCounts = {
  "LOC-001": {
    totalMaterials: 42,
    lowStockItems: 3,
  },
  "LOC-002": {
    totalMaterials: 28,
    lowStockItems: 2,
  },
  "LOC-003": {
    totalMaterials: 31,
    lowStockItems: 1,
  },
  "LOC-004": {
    totalMaterials: 24,
    lowStockItems: 2,
  },
};

// DYNAMIC LOCATION SUMMARY
const locationSummary = locations.map((location) => ({
  location: location.code,
  totalMaterials: stockCounts[location.code]?.totalMaterials ?? 0,
  lowStockItems: stockCounts[location.code]?.lowStockItems ?? 0,
}));

  return (
  <AdminLayout>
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

      {/* LOCATION SUMMARY */}
      <StockSummaryTable data={locationSummary} />
    </div>
  </AdminLayout>
);
}

export default AdminDashboard;