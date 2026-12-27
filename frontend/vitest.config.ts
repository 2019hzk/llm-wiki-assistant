import { resolve } from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // Next.js preserves JSX for its compiler; Vitest needs to transform it directly.
  oxc: { jsx: { runtime: "automatic" } },
  resolve: {
    alias: {
      "@": resolve(__dirname, "src"),
    },
  },
  test: {
    environment: "jsdom",
    globals: true,
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
  },
});
