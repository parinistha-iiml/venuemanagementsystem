import React from "react";

// Status/role colours stay semantically distinct (amber = pending, emerald =
// approved, red = rejected, etc.) so state is still readable at a glance —
// only the ones that were generic blue/purple move onto the neon brand tokens.
const STATUS_VARIANTS = {
  DRAFT: "bg-neon-muted/40 text-zinc-300 border-neon-border",
  PENDING: "bg-amber-500/20 text-amber-300 border-amber-500/30",
  APPROVED: "bg-emerald-500/20 text-emerald-300 border-emerald-500/30",
  REJECTED: "bg-red-500/20 text-red-300 border-red-500/30",
  MODIFIED: "bg-neon-primary/20 text-neon-primary border-neon-primary/30",
  COMPLETED: "bg-neon-secondary/20 text-neon-secondary border-neon-secondary/30",
  CANCELLED: "bg-neon-muted/40 text-zinc-400 border-neon-border",

  ADMIN: "bg-neon-secondary/20 text-neon-secondary border-neon-secondary/30",
  APPROVER: "bg-amber-500/20 text-amber-300 border-amber-500/30",
  BOOKER: "bg-neon-primary/20 text-neon-primary border-neon-primary/30",
};

export function Badge({ children, status, variant = "blue", className = "" }) {
  const variantClass =
    STATUS_VARIANTS[status] ||
    STATUS_VARIANTS[variant] ||
    "bg-neon-primary/20 text-neon-primary border-neon-primary/30";

  return (
    <span
      className={`inline-flex items-center px-2.5 py-0.5 text-xs font-medium rounded-full border ${variantClass} ${className}`}
    >
      {children || status}
    </span>
  );
}
