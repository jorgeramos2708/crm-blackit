import { defineConfig } from "vitest/config";

const httpTests = [
  "src/security-regression.test.ts",
  "src/activities-post.test.ts",
];

export default defineConfig(({ mode }) => ({
  test: {
    environment: "node",
    include: mode === "http" ? httpTests : ["src/**/*.{test,spec}.ts"],
    exclude: mode === "http" ? [] : httpTests,
    coverage: {
      provider: "v8",
      reporter: ["text", "json", "html"],
      exclude: [
        "node_modules/",
        "dist/",
        "**/*.d.ts",
        "**/*.config.*",
        "src/server.ts",
        "src/migrate.ts",
        "src/seed.ts",
      ],
    },
    globals: true,
    setupFiles: ["src/test/setup.ts"],
  },
}));
