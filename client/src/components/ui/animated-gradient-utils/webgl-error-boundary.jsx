import { Component } from "react";
import { cn } from "../../../lib/utils.js";

// Catches render-time errors from the WebGL canvas (e.g. context creation
// throwing in an unusual browser) so one bad GPU doesn't crash the page.
export class WebGLErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error) {
    console.error("AnimatedGradient WebGL error:", error);
  }

  render() {
    if (this.state.hasError) {
      return this.props.fallback ?? null;
    }
    return this.props.children;
  }
}

// Static CSS gradient shown when WebGL2 isn't available at all (old browser,
// disabled GPU, etc.) so the surface still looks intentional instead of blank.
export function WebGLFallback({ className }) {
  return (
    <div
      className={cn(
        "bg-gradient-to-br from-slate-900 via-indigo-950 to-slate-900",
        className
      )}
    />
  );
}
