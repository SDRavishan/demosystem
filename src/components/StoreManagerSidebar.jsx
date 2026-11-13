import { NavLink } from "react-router-dom";

const menuItems = [
  {
    name: "Dashboard",
    path: "/store/dashboard",
    icon: "home",
  },
  {
    name: "Current Stock",
    path: "/store/current-stock",
    icon: "database",
  },
  {
    name: "Materials",
    path: "/store/materials",
    icon: "package_2",
  },
  {
    name: "Categories",
    path: "/store/categories",
    icon: "widgets",
  },
  {
    name: "Stock Transaction",
    path: "/store/stock-transaction",
    icon: "swap_vert",
  },
  {
    name: "Material Requests",
    path: "/store/material-requests",
    icon: "request_page",
  },
  {
    name: "Stock Transfer",
    path: "/store/stock-transfer",
    icon: "sync_alt",
  },
  {
    name: "Stock Adjustment",
    path: "/store/stock-adjustment",
    icon: "tune",
  },
  {
    name: "Transaction History",
    path: "/store/history",
    icon: "history",
  },
  {
    name: "Reports",
    path: "/store/reports",
    icon: "description",
  },
  {
    name: "Stock Assistant",
    path: "/store/stock-assistant",
    icon: "support_agent",
  },
];

function StoreManagerSidebar({ isOpen, onClose }) {
  return (
    <>
      {/* Mobile dark overlay */}
      {isOpen && (
        <div
          onClick={onClose}
          className="fixed inset-0 z-40 bg-black/40 lg:hidden"
        />
      )}

      {/* Sidebar */}
      <aside
        className={`
          fixed left-0 top-0 z-50 h-screen w-[270px]
          bg-[#082332] text-white
          transition-transform duration-300
          lg:translate-x-0
          ${isOpen ? "translate-x-0" : "-translate-x-full"}
        `}
      >
        {/* Brand */}
        <div className="flex items-start justify-between px-8 py-6">
          <h1 className="text-[28px] font-bold leading-tight">
            <span className="text-[var(--primary)]">
              SUMITHRA
            </span>
            <br />
            GARMENT
          </h1>

          {/* Mobile close button */}
          <button
            onClick={onClose}
            className="mt-1 text-white lg:hidden"
          >
            <span className="material-symbols-outlined text-[28px]">
              close
            </span>
          </button>
        </div>

        {/* Navigation */}
        <nav className="h-[calc(100vh-115px)] overflow-y-auto px-4 pb-6">
          {menuItems.map((item) => (
            <NavLink
              key={item.path}
              to={item.path}
              onClick={onClose}
              className={({ isActive }) =>
                `mb-2 flex items-center gap-4 rounded-lg px-5 py-3
                text-[15px] transition ${
                  isActive
                    ? "bg-[#123E50]"
                    : "hover:bg-[#123E50]"
                }`
              }
            >
              <span className="material-symbols-outlined text-[22px]">
                {item.icon}
              </span>

              <span>{item.name}</span>
            </NavLink>
          ))}
        </nav>
      </aside>
    </>
  );
}

export default StoreManagerSidebar;