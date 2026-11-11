import { useState } from "react";
import Sidebar from "../components/Sidebar";
import Topbar from "../components/Topbar";
import { useUsers } from "../context/UserContext";




function AdminLayout({ children }) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const { loggedUser } = useUsers();

  return (
    <div className="min-h-screen bg-[var(--page-bg)]">

      <Sidebar
        isOpen={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
      />

      <div className="lg:ml-[270px]">

        <Topbar
  onMenuClick={() => setSidebarOpen(true)}
  role="Admin"
  name={loggedUser?.fullName || "Admin User"}
/>

        <main className="px-4 pb-6 pt-[85px] sm:px-6 lg:px-7 lg:pt-[92px]">
          {children}
        </main>

      </div>
    </div>
  );
}

export default AdminLayout;