import { useState, useRef, useEffect } from "react";
import { NavLink, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext.jsx";
import { Badge } from "./ui/Badge.jsx";
import NotificationBell from "./NotificationBell.jsx";

const NAV_ITEMS = {
  BOOKER: [
    { to: "/home", label: "Home", icon: "🏠" },
    { to: "/dashboard", label: "My Bookings", icon: "📋" },
    { to: "/my-availability", label: "Availability", icon: "🗓" },
    { to: "/search", label: "Search Venues", icon: "🔍" },
    { to: "/notifications", label: "Notifications", icon: "🔔" },
  ],
  APPROVER: [
    { to: "/approvals", label: "Approvals", icon: "✅" },
    { to: "/block-venue", label: "Block Venue", icon: "🚫" },
    { to: "/notifications", label: "Notifications", icon: "🔔" },
  ],
  ADMIN: [
    { to: "/admin/venues", label: "Customize Venues", icon: "🏢" },
    { to: "/block-venue", label: "Block Venue", icon: "🚫" },
    { to: "/admin", label: "Admin", icon: "⚙️" },
    { to: "/admin/users", label: "Users", icon: "👥" },
  ],
};

export default function Layout({ children }) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const profileMenuRef = useRef(null);
  const navItems = NAV_ITEMS[user?.role] || NAV_ITEMS.BOOKER;
  const showBell = user?.role === "BOOKER" || user?.role === "APPROVER";

  const handleLogout = () => {
    logout();
    navigate("/login");
  };

  // Close the profile dropdown on an outside click, same convention as the
  // mobile drawer's overlay-click-to-close above.
  useEffect(() => {
    if (!profileMenuOpen) return;
    const handleClickOutside = (e) => {
      if (profileMenuRef.current && !profileMenuRef.current.contains(e.target)) {
        setProfileMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [profileMenuOpen]);

  return (
    <div className="min-h-screen bg-neon-background flex flex-col md:flex-row">
      {/* Mobile Drawer Overlay */}
      {mobileMenuOpen && (
        <div
          className="md:hidden fixed inset-0 bg-black/60 backdrop-blur-sm z-40"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Sidebar Navigation */}
      <aside
        className={`w-64 border-r border-neon-border backdrop-blur-xl bg-neon-card/95 md:bg-neon-card/60 flex flex-col transition-all duration-300 fixed md:static inset-y-0 left-0 z-50 ${
          mobileMenuOpen ? "translate-x-0" : "-translate-x-full md:translate-x-0"
        }`}
      >
        <div className="p-6 border-b border-neon-border flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-gradient-to-br from-neon-primary to-neon-secondary rounded-2xl flex items-center justify-center shadow-lg">
              <span className="text-neon-ink text-lg">🏛</span>
            </div>
            <div>
              <h2 className="text-neon-ink font-bold text-sm">Venue Booking</h2>
              <p className="text-neon-muted-foreground text-xs">IIM Lucknow</p>
            </div>
          </div>
          <button
            onClick={() => setMobileMenuOpen(false)}
            className="md:hidden text-neon-muted-foreground hover:text-neon-ink p-1"
          >
            ✕
          </button>
        </div>

        <nav className="flex-1 p-4 space-y-1 overflow-y-auto">
          {navItems.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === "/admin" || item.to === "/dashboard"}
              onClick={() => setMobileMenuOpen(false)}
              className={({ isActive }) =>
                `flex items-center gap-3 px-3 py-2.5 rounded-full text-sm transition-all duration-200 ${
                  isActive
                    ? "bg-neon-primary/15 text-neon-ink border border-neon-primary/40 font-medium shadow-sm"
                    : "text-neon-muted-foreground hover:text-neon-ink hover:bg-neon-muted/50"
                }`
              }
            >
              <span>{item.icon}</span>
              <span>{item.label}</span>
            </NavLink>
          ))}
        </nav>

        {/* User info */}
        <div className="p-4 border-t border-neon-border">
          <div className="flex items-center gap-3 mb-3">
            <div className="w-8 h-8 rounded-full bg-gradient-to-br from-neon-primary to-neon-secondary flex items-center justify-center text-neon-background text-sm font-bold shadow-md">
              {user?.name?.charAt(0) || "?"}
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-neon-ink text-sm font-medium truncate">{user?.name}</p>
              <div className="flex items-center gap-1 mt-0.5">
                <Badge status={user?.role} className="text-[10px] py-0 px-1.5" />
                {user?.approverTier && (
                  <span className="text-[10px] text-neon-muted-foreground font-mono">T{user.approverTier}</span>
                )}
              </div>
            </div>
          </div>
          <button
            onClick={handleLogout}
            id="logout-btn"
            className="w-full px-3 py-1.5 text-sm text-red-600/80 hover:text-red-600 hover:bg-red-500/10 rounded-full transition text-left"
          >
            Sign Out
          </button>
        </div>
      </aside>

      {/* Main column: sticky header + content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-40 backdrop-blur-xl bg-neon-card/60 border-b border-neon-border">
          <div className="flex items-center justify-between gap-3 px-4 md:px-8 py-3">
            <button
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
              className="md:hidden p-2 text-neon-muted-foreground hover:text-neon-ink rounded-full border border-neon-border shrink-0"
              aria-label="Toggle menu"
            >
              {mobileMenuOpen ? "✕" : "☰"}
            </button>

            <div className="flex items-center gap-3 shrink-0 ml-auto">
              <div className="hidden sm:flex items-center gap-2">
                <Badge status={user?.role} className="text-[10px]" />
                {user?.approverTier && (
                  <span className="text-[10px] text-neon-muted-foreground font-mono">Tier {user.approverTier}</span>
                )}
              </div>
              {showBell && <NotificationBell />}
              <div className="relative" ref={profileMenuRef}>
                <button
                  onClick={() => setProfileMenuOpen((open) => !open)}
                  aria-label="Account menu"
                  aria-haspopup="true"
                  aria-expanded={profileMenuOpen}
                  className="w-9 h-9 rounded-full bg-gradient-to-br from-neon-primary to-neon-secondary flex items-center justify-center text-neon-background text-sm font-bold shadow-md shrink-0 hover:brightness-110 transition"
                >
                  {user?.name?.charAt(0) || "?"}
                </button>

                {profileMenuOpen && (
                  <div className="absolute right-0 mt-2 w-56 rounded-2xl border border-neon-border bg-neon-card/95 backdrop-blur-xl shadow-2xl overflow-hidden z-50">
                    <div className="p-3 border-b border-neon-border">
                      <p className="text-neon-ink text-sm font-medium truncate">{user?.name}</p>
                      <div className="flex items-center gap-1.5 mt-1">
                        <Badge status={user?.role} className="text-[10px] py-0 px-1.5" />
                        {user?.approverTier && (
                          <span className="text-[10px] text-neon-muted-foreground font-mono">Tier {user.approverTier}</span>
                        )}
                      </div>
                    </div>
                    <button
                      onClick={() => {
                        setProfileMenuOpen(false);
                        handleLogout();
                      }}
                      id="top-nav-logout-btn"
                      className="w-full px-3 py-2.5 text-sm text-red-600/80 hover:text-red-600 hover:bg-red-500/10 transition text-left"
                    >
                      Sign Out
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        </header>

        {/* Main content */}
        <main className="flex-1 p-4 md:p-8 overflow-x-hidden">{children}</main>
      </div>
    </div>
  );
}