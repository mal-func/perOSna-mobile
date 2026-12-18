import { defineConfig } from "vitest/config";

export default defineConfig({
  root: "mobile",
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    clearMocks: true,
    restoreMocks: true,
  },
});
