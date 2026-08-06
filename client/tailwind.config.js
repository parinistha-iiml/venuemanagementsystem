/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,jsx}"],
  theme: {
    extend: {
      colors: {
        // "webly-liquid-neon" theme (21st.dev, by Vivaan Vora) — approximated
        // from the published swatches; nudge these if you have exact hex/oklch.
        neon: {
          background: "#09090b",
          card: "#111114",
          border: "#27272a",
          primary: "#22d3ee",
          "primary-foreground": "#052e33",
          secondary: "#f6339a",
          "secondary-foreground": "#ffffff",
          accent: "#22d3ee",
          muted: "#27272a",
          "muted-foreground": "#a1a1aa",
          destructive: "#7f1d2d",
          "destructive-foreground": "#fecdd3",
        },
      },
      borderRadius: {
        neon: "3rem",
      },
    },
  },
  plugins: [],
};
