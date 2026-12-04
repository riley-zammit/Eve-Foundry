import { defineConfig } from "vitest/config";

export default defineConfig({
    test: {
        include: ["test/**/*.test.ts", "apps/*/test/**/*.test.ts", "packages/*/test/**/*.test.ts"],
        exclude: ["**/node_modules/**", "**/.next/**", "apps/web/e2e/**"],
        globalSetup: ["./test/support/global-setup.ts"],
        setupFiles: ["./test/support/setup.ts"],
        // Database tests share one database, so files run one at a time.
        fileParallelism: false,
    },
});
