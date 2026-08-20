const STATUS_BAR_COLORS = {
  DRAFT: "bg-gray-400",
  PENDING: "bg-amber-400",
  APPROVED: "bg-emerald-400",
  REJECTED: "bg-red-400",
  MODIFIED: "bg-blue-400",
  COMPLETED: "bg-purple-400",
  CANCELLED: "bg-gray-500",
};

function Bar({ label, count, max, colorClass = "bg-blue-400" }) {
  const pct = max > 0 ? Math.max((count / max) * 100, count > 0 ? 4 : 0) : 0;
  return (
    <div className="flex items-center gap-3 text-sm">
      <span className="w-32 shrink-0 text-neon-muted-foreground truncate" title={label}>
        {label}
      </span>
      <div className="flex-1 h-5 bg-neon-muted rounded overflow-hidden">
        <div
          className={`h-full ${colorClass} rounded transition-all duration-300`}
          style={{ width: `${pct}%` }}
        />
      </div>
      <span className="w-8 text-right text-neon-ink font-medium shrink-0">{count}</span>
    </div>
  );
}

/**
 * Renders the /api/admin/metrics/utilization payload as two small bar
 * charts: booking status breakdown, and approved-booking count per venue.
 * venueNameById is a lookup the caller builds from its own venues fetch,
 * since the metrics endpoint only returns venueId.
 */
export default function UtilizationChart({ metrics, venueNameById = {} }) {
  if (!metrics) return null;

  const statusEntries = Object.entries(metrics.statusBreakdown || {});
  const maxStatusCount = Math.max(0, ...statusEntries.map(([, c]) => c));

  const venueEntries = (metrics.venueUtilization || [])
    .map((v) => ({
      venueId: v.venueId,
      name: venueNameById[v.venueId] || v.venueId,
      count: v._count?.id ?? 0,
    }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);
  const maxVenueCount = Math.max(0, ...venueEntries.map((v) => v.count));

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
      <div>
        <h3 className="text-sm font-semibold text-neon-muted-foreground mb-3">
          Bookings by Status ({metrics.totalBookings} total, last 30 days)
        </h3>
        {statusEntries.length === 0 ? (
          <p className="text-neon-muted-foreground text-sm italic">No bookings in this period.</p>
        ) : (
          <div className="space-y-2">
            {statusEntries.map(([status, count]) => (
              <Bar
                key={status}
                label={status}
                count={count}
                max={maxStatusCount}
                colorClass={STATUS_BAR_COLORS[status] || "bg-blue-400"}
              />
            ))}
          </div>
        )}
      </div>

      <div>
        <h3 className="text-sm font-semibold text-neon-muted-foreground mb-3">
          Most-Booked Venues (approved, last 30 days)
        </h3>
        {venueEntries.length === 0 ? (
          <p className="text-neon-muted-foreground text-sm italic">No approved bookings in this period.</p>
        ) : (
          <div className="space-y-2">
            {venueEntries.map((v) => (
              <Bar key={v.venueId} label={v.name} count={v.count} max={maxVenueCount} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
