import {
  Chart as ChartJS,
  BarController,
  CategoryScale,
  LinearScale,
  BarElement,
  Tooltip,
  Legend,
} from "chart.js";
import { Bar } from "react-chartjs-2";
ChartJS.register(
  BarController,
  CategoryScale,
  LinearScale,
  BarElement,
  Tooltip,
  Legend,
);

export default function DashboardStockChart({ overview }) {
  const values = [overview.normal, overview.warning, overview.low];
  const data = {
    labels: ["Normal", "Warning", "Low Stock"],
    datasets: [
      {
        label: "Stock records",
        data: values,
        backgroundColor: ["#22C55E", "#F59E0B", "#F20D24"],
        borderRadius: 7,
        maxBarThickness: 75,
      },
    ],
  };
  const options = {
    responsive: true,
    maintainAspectRatio: false,
    animation: false,
    plugins: { legend: { display: false }, tooltip: { displayColors: false } },
    scales: {
      x: {
        grid: { display: false },
        border: { display: false },
        ticks: {
          color: "#5F7399",
          font: {
            family: "Poppins, Arial, sans-serif",
            size: 14,
            weight: "bold",
          },
        },
      },
      y: {
        beginAtZero: true,
        suggestedMax: Math.max(1, ...values),
        title: {
          display: true,
          text: "Stock records",
          color: "#5F7399",
          font: { size: 14, weight: "600" },
        },
        border: { display: false },
        grid: { color: "#EDF1F6" },
        ticks: {
          precision: 0,
          color: "#5F7399",
          font: { size: 14, weight: "500" },
        },
      },
    },
  };
  return (
    <div className="relative h-[270px] w-full sm:h-[300px]">
      <Bar
        data={data}
        options={options}
        role="img"
        aria-label={`Stock records: ${overview.normal} normal, ${overview.warning} warning, ${overview.low} low stock.`}
        fallbackContent={
          <p>
            Normal: {overview.normal}. Warning: {overview.warning}. Low stock:{" "}
            {overview.low}.
          </p>
        }
      />
    </div>
  );
}