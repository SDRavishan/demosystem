function StatCard({ title, value, icon, iconBg, iconColor }) {
  return (
    <div
      className="
        flex min-h-[120px] items-center gap-4
        rounded-xl bg-white p-4 shadow-sm

        sm:min-h-[135px]
        sm:gap-5
        sm:p-5

        lg:min-h-[145px]
      "
    >
      <div
        className="
          flex h-[50px] w-[50px]
          shrink-0 items-center justify-center
          rounded-xl

          sm:h-[56px] sm:w-[56px]

          lg:h-[60px] lg:w-[60px]
        "
        style={{ backgroundColor: iconBg }}
      >
        <span
  className="material-symbols-outlined"
  style={{
    color: iconColor,
    fontSize: "40px",
  }}
>
  {icon}
</span>
      </div>

      <div className="min-w-0">
        <p
          className="
            text-[13px] font-medium
            text-[var(--dark)]

            sm:text-[14px]

            lg:text-[16px]
          "
        >
          {title}
        </p>

        <h3
          className="
            mt-1 text-[26px] font-semibold
            text-[var(--dark)]

            sm:text-[29px]

            lg:text-[32px]
          "
        >
          {value}
        </h3>
      </div>
    </div>
  );
}

export default StatCard;