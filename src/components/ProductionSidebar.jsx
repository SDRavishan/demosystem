import { NavLink } from "react-router-dom";

const menuItems = [
  {
    name: "Dashboard",
    path: "/production/dashboard",
    icon: "home",
  },
  {
    name: "Current Stock",
    path: "/production/current-stock",
    icon: "database",
  },
  {
    name: "Request Materials",
    path: "/production/request-materials",
    icon: "post_add",
  },
  {
    name: "Stock Assistant",
    path: "/production/stock-assistant",
    icon: "support_agent",
  },
];

function ProductionSidebar({ isOpen, onClose }) {
  return (
    <>
      {isOpen && (
        <div
          onClick={onClose}
          className="fixed inset-0 z-40 bg-black/40 lg:hidden"
        />
      )}

      <aside
        className={`
          fixed left-0 top-0 z-50 h-screen w-[270px]
          bg-[#082332] text-white
          transition-transform duration-300
          lg:translate-x-0
          ${isOpen ? "translate-x-0" : "-translate-x-full"}
        `}
      >
        <div className="flex items-start justify-between px-8 py-6">
          <h1 className="text-[28px] font-bold leading-tight">
            <span className="text-[var(--primary)]">
              SUMITHRA
            </span>
            <br />
            GARMENT
          </h1>

          <button
            onClick={onClose}
            className="mt-1 text-white lg:hidden"
          >
            <span className="material-symbols-outlined text-[28px]">
              close
            </span>
          </button>
        </div>

        <nav className="h-[calc(100vh-115px)] overflow-y-auto px-4 pb-6">
          {menuItems.map((item, index) => (
            <div key={item.path}>
              {index === 3 && (
                <div className="my-5 border-t border-white/30" />
              )}

              <NavLink
                to={item.path}
                onClick={onClose}
                className={({ isActive }) =>
                  `mb-2 flex items-center gap-4 rounded-lg px-5 py-3 text-[15px] transition ${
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
            </div>
          ))}
        </nav>
      </aside>
    </>
  );
}

export default ProductionSidebar;