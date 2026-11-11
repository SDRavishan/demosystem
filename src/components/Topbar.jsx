function Topbar({ onMenuClick, role, name }) {
  return (
    <header
      className="
        fixed right-0 top-0 z-30
        flex h-[65px] w-full
        items-center justify-between
        border-b border-gray-200
        bg-white px-4 sm:px-6
        lg:w-[calc(100%-270px)]
        lg:justify-end
        lg:px-8
      "
    >
      <button
        onClick={onMenuClick}
        className="flex items-center justify-center lg:hidden"
      >
        <span className="material-symbols-outlined text-[28px] text-[var(--dark)]">
          menu
        </span>
      </button>

      <div className="flex items-center gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#F4F8FC]">
          <span className="material-symbols-outlined text-[#5F7399]">
            person
          </span>
        </div>

        <div className="hidden sm:block">
          <p className="text-[15px] font-medium text-[var(--dark)]">
            {role}
          </p>

          <p className="text-[13px] text-[var(--secondary)]">
            {name}
          </p>
        </div>
      </div>
    </header>
  );
}

export default Topbar;