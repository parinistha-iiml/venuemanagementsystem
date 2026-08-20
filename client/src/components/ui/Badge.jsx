import React from "react";

// Status/role colours stay semantically distinct (amber = pending, emerald =
// approved, red = rejected, etc.) so state is still readable at a glance —
// only the ones that were generic blue/purple move onto the neon brand tokens.
// Text weights (e.g. amber-700 not amber-300) are tuned for the light
// background — the darker weight is what keeps them legible on a light
// translucent fill; a lighter weight assumed the old dark theme.
const STATUS_VARIANTS = {
  DRAFT: "bg-neon-muted/60 text-neon-muted-foreground border-neon-border",
  PENDING: "bg-amber-500/15 text-amber-700 border-amber-500/30",
  APPROVED: "bg-emerald-500/15 text-emerald-700 border-emerald-500/30",
  REJECTED: "bg-red-500/15 text-red-700 border-red-500/30",
  MODIFIED: "bg-neon-primary/15 text-neon-primary border-neon-primary/30",
  COMPLETED: "bg-neon-secondary/30 text-neon-secondary-foreground border-neon-secondary/40",
  CANCELLED: "bg-neon-muted/60 text-neon-muted-foreground border-neon-border",

  ADMIN: "bg-neon-secondary/30 text-neon-secondary-foreground border-neon-secondary/40",
  APPROVER: "bg-amber-500/15 text-amber-700 border-amber-500/30",
  BOOKER: "bg-neon-primary/15 text-neon-primary border-neon-primary/30",
};

export function Badge({ children, status, variant = "blue", className = "" }) {
  const variantClass =
    STATUS_VARIANTS[status] ||
    STATUS_VARIANTS[variant] ||
    "bg-neon-primary/15 text-neon-primary border-neon-primary/30";

  return (
    <span
      className={`inline-flex items-center px-2.5 py-0.5 text-xs font-medium rounded-full border ${variantClass} ${className}`}
    >
      {children || status}
    </span>
  );
}