import { defineConfig, env } from "prisma/config";

// DATABASE_URL lives in the repo root's .env.local, shared with the agent and web app.
// CI and Vercel set DATABASE_URL directly.
if (!process.env.DATABASE_URL) {
    process.loadEnvFile("../../.env.local");
}

// Migrations need a direct connection; Neon's pooled DATABASE_URL can't hold migrate's locks.
export default defineConfig({
    schema: "prisma/schema.prisma",
    datasource: {
        url: process.env.DATABASE_URL_UNPOOLED ?? env("DATABASE_URL"),
    },
});
