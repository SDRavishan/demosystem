import { useState } from "react";
import StoreManagerSidebar from "../components/StoreManagerSidebar";
import Topbar from "../components/Topbar";
import { useUsers } from "../context/UserContext";



function StoreManagerLayout({ children }) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const { loggedUser } = useUsers();

  return (
    <div className="min-h-screen bg-[var(--page-bg)]">

      <StoreManagerSidebar
        isOpen={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
      />

      <div className="lg:ml-[270px]">

       <Topbar
        onMenuClick={() => setSidebarOpen(true)}
        role="Store Manager"
        name={loggedUser?.fullName || "Store Manager"}
        />

        <main className="px-4 pb-6 pt-[85px] sm:px-6 lg:px-7 lg:pt-[92px]">
          {children}
        </main>

      </div>
    </div>
  );
}

export default StoreManagerLayout;