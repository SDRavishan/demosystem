import { NavLink } from "react-router-dom";

const menuItems = [
  { name: "Dashboard", path: "/admin/dashboard", icon: "home" },
  { name: "Current Stock", path: "/admin/current-stock", icon: "database" },
  { name: "Materials", path: "/admin/materials", icon: "package_2" },
  { name: "Categories", path: "/admin/categories", icon: "widgets" },
  { name: "User Management", path: "/admin/users", icon: "group" },
  { name: "Storage Locations", path: "/admin/locations", icon: "warehouse" }, 
  { name: "Adjustment Requests", path: "/admin/adjustments", icon: "tune" },
  { name: "Transaction History", path: "/admin/history", icon: "history" },
  { name: "Reports", path: "/admin/reports", icon: "description" },
  { name: "Stock Assistant", path: "/admin/stock-assistant", icon: "support_agent" },
];

function Sidebar({ isOpen, onClose }) {
  return (
    <>
      {/* MOBILE OVERLAY */}
      {isOpen && (
        <div
          onClick={onClose}
          className="fixed inset-0 z-40 bg-black/40 lg:hidden"
        />
      )}

      {/* SIDEBAR */}
      <aside
        className={`
          fixed left-0 top-0 z-50 h-screen w-[270px]
          bg-[#082332] text-white
          transition-transform duration-300

          lg:translate-x-0

          ${
            isOpen
              ? "translate-x-0"
              : "-translate-x-full"
          }
        `}
      >
        {/* BRAND */}
        <div className="flex items-start justify-between px-8 py-6">
          <h1 className="text-[28px] font-bold leading-tight">
            <span className="text-[var(--primary)]">
              SUMITHRA
            </span>
            <br />
            GARMENT
          </h1>

          {/* MOBILE CLOSE BUTTON */}
          <button
            onClick={onClose}
            className="mt-1 text-white lg:hidden"
          >
            <span className="material-symbols-outlined text-[28px]">
              close
            </span>
          </button>
        </div>

        {/* NAVIGATION */}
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

export default Sidebar;