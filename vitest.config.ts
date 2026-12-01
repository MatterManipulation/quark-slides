import { defineConfig } from "vitest/config";

export default defineConfig({
  // The engine's packages resolve to its source in engine/, as tsconfig.json's paths say for the build.
  resolve: { tsconfigPaths: true },
  test: {
    include: ["test/**/*.test.ts", "test/**/*.test.tsx", "engine/**/__tests__/**/*.test.ts"],
    // The engine's tests were written for Bun, which runs its heaviest ones (a paint fuzz,
    // about 5 s here) faster.
    testTimeout: 20_000,
  },
});
