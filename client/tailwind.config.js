/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,jsx}"],
  theme: {
    extend: {
      colors: {
        // "T3 Chat" theme (21st.dev, by Serafim) — light mauve/burgundy
        // palette, approximated from the published theme preview swatches;
        // nudge these if you have exact hex/oklch. Applies everywhere
        // EXCEPT LoginPage.jsx, which is intentionally self-contained
        // (hardcoded slate/blue classes, no neon-* tokens) and unaffected
        // by this palette.
        neon: {
          background: "#fdf2fa",
          card: "#fdf4fb",
          border: "#f1d9ec",
          primary: "#7a2048",
          "primary-foreground": "#fdf2fa",
          secondary: "#e3b6da",
          "secondary-foreground": "#5b1638",
          accent: "#eec3e6",
          "accent-foreground": "#5b1638",
          muted: "#f6e3f1",
          // Darkened from the initial estimate — the lighter value read as
          // "barely visible" against the sidebar/card backgrounds (roughly
          // 3:1 contrast, under WCAG AA's 4.5:1 minimum for normal text).
          // This is used everywhere as secondary/label/hint text, so it
          // needs to hold up against neon-card and neon-background both.
          "muted-foreground": "#6b3355",
          destructive: "#9f3a3a",
          "destructive-foreground": "#fdf2fa",
          // Body/heading ink — distinct from `primary` (buttons/accents).
          // Replaces every hardcoded text-white / text-zinc-* from the old
          // dark theme, where white-on-dark and near-black-on-light play
          // the same "primary text" role.
          ink: "#3d1428",
        },
      },
      borderRadius: {
        neon: "1.5rem",
      },
    },
  },
  plugins: [],
};