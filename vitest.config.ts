import { defineConfig } from "vitest/config";

export default defineConfig({
    test: {
        include: ["apps/**/*.test.ts", "packages/**/*.test.ts", "agent/**/*.test.ts"],
        exclude: ["**/node_modules/**", "**/.next/**", "apps/web/e2e/**"],
        globalSetup: ["./test/global-setup.ts"],
        setupFiles: ["./test/setup.ts"],
        // Database tests share one database, so files run one at a time.
        fileParallelism: false,
    },
});
