import React from "react";

export function Button({
  children,
  variant = "primary",
  size = "md",
  disabled = false,
  loading = false,
  className = "",
  type = "button",
  onClick,
  ...props
}) {
  const baseStyles =
    "inline-flex items-center justify-center font-medium rounded-neon transition-all duration-200 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-offset-neon-background disabled:opacity-50 disabled:cursor-not-allowed";

  const variants = {
    primary:
      "bg-neon-primary hover:brightness-110 text-neon-primary-foreground shadow-lg shadow-neon-primary/20 hover:shadow-neon-primary/30 focus:ring-neon-primary",
    secondary:
      "bg-neon-secondary hover:brightness-110 text-neon-secondary-foreground shadow-lg shadow-neon-secondary/20 hover:shadow-neon-secondary/30 focus:ring-neon-secondary",
    outline:
      "bg-transparent hover:bg-neon-muted/50 text-neon-ink border border-neon-border hover:border-neon-primary/50 focus:ring-neon-primary",
    success:
      "bg-emerald-600 hover:bg-emerald-500 text-white shadow-lg hover:shadow-emerald-500/25 focus:ring-emerald-500",
    danger:
      "bg-neon-destructive hover:brightness-110 text-white shadow-lg hover:shadow-neon-destructive/25 focus:ring-neon-destructive",
    ghost:
      "bg-transparent hover:bg-neon-muted/50 text-neon-primary hover:text-neon-ink focus:ring-neon-border",
  };

  const sizes = {
    sm: "px-3 py-1.5 text-xs",
    md: "px-4 py-2 text-sm",
    lg: "px-5 py-2.5 text-base",
  };

  return (
    <button
      type={type}
      disabled={disabled || loading}
      onClick={onClick}
      className={`${baseStyles} ${variants[variant] || variants.primary} ${sizes[size] || sizes.md} ${className}`}
      {...props}
    >
      {loading ? (
        <span className="flex items-center gap-2">
          <span className="w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin" />
          <span>Processing…</span>
        </span>
      ) : (
        children
      )}
    </button>
  );
}