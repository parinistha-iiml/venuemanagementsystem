import { NavLink } from "react-router-dom";

const TABS = [
  { to: "/admin/venues", label: "Venues" },
  { to: "/admin/approval-chains", label: "Approval Chains" },
];

export default function AdminVenueTabs() {
  return (
    <div className="flex gap-1 border-b border-white/10 mb-6">
      {TABS.map((tab) => (
        <NavLink
          key={tab.to}
          to={tab.to}
          className={({ isActive }) =>
            `px-4 py-2.5 text-sm font-medium border-b-2 -mb-px transition ${
              isActive
                ? "border-blue-500 text-white"
                : "border-transparent text-blue-200/60 hover:text-white hover:border-white/20"
            }`
          }
        >
          {tab.label}
        </NavLink>
      ))}
    </div>
  );
}
