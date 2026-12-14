import type { Config } from "tailwindcss";

export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        bar: {
          bg: "#1f2023",
          surface: "#2a2b2f",
          elevated: "#35363b",
          border: "#34363b",
        },
        ink: {
          primary: "#f2f2f3",
          secondary: "#8e8f95",
          tertiary: "#6e6f75",
          muted: "#4a4b50",
        },
        accent: "#0a84ff",
      },
      fontFamily: {
        sans: ["Inter", "system-ui", "sans-serif"],
        mono: ["ui-monospace", "SFMono-Regular", "monospace"],
      },
    },
  },
  plugins: [],
} satisfies Config;
