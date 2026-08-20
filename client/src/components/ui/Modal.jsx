import React from "react";

export function Modal({ isOpen, onClose, title, children, maxWidth = "max-w-lg" }) {
  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className={`backdrop-blur-xl bg-neon-card/95 border border-neon-border rounded-[2rem] shadow-2xl w-full ${maxWidth} max-h-[85vh] flex flex-col overflow-hidden p-6`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-4 border-b border-neon-border pb-3 shrink-0">
          <h2 className="text-xl font-bold text-neon-ink">{title}</h2>
          {onClose && (
            <button
              onClick={onClose}
              className="text-neon-primary hover:text-neon-ink p-1 rounded-full hover:bg-neon-muted/50 transition"
              aria-label="Close modal"
            >
              ✕
            </button>
          )}
        </div>
        <div className="overflow-y-auto">{children}</div>
      </div>
    </div>
  );
}