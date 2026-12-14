import type { Config } from "tailwindcss";
export default {
  darkMode: ["class"],
  theme: {
    container: { center: true, padding: "2rem", screens: { "2xl": "1400px" } },
    extend: {
      fontFamily: { sans: ["Inter", "system-ui", "sans-serif"], display: ['"Playfair Display"', "serif"] },
      colors: { primary: { DEFAULT: "hsl(var(--primary))" } },
    },
  },
} satisfies Config;
