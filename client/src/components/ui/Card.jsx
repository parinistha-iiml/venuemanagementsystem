import React from "react";

export function Card({ children, className = "", hover = true, ...props }) {
  return (
    <div
      className={`backdrop-blur-xl bg-neon-card/70 border border-neon-border rounded-[2rem] p-5 ${
        hover ? "hover:bg-neon-card/90 hover:border-neon-primary/40 transition-all duration-200" : ""
      } ${className}`}
      {...props}
    >
      {children}
    </div>
  );
}
