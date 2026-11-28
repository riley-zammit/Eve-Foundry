import { existsSync } from "node:fs";
import { defineConfig } from "prisma/config";

// DATABASE_URL lives in the repo root's .env.local, shared with the agent and web app.
// CI and Vercel set DATABASE_URL directly.
const localEnvFile = "../../.env.local";
if (!process.env.DATABASE_URL && existsSync(localEnvFile)) {
    process.loadEnvFile(localEnvFile);
}

// Migrations need a direct connection; Neon's pooled DATABASE_URL can't hold migrate's locks.
export default defineConfig({
    schema: "prisma/schema.prisma",
    datasource: {
        // `prisma generate` runs on install and doesn't need a URL, so don't throw when it's unset.
        url: process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL ?? "",
    },
});
