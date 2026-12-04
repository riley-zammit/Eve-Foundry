import { defineConfig, devices } from "@playwright/test";
import { testDatabaseUrl } from "../../test/support/database";
import { DISCORD_INSTALL_URL, TELEGRAM_BOT_USERNAME } from "./e2e/bots";

const PORT = 3200;

// The same .env.local the app and the integration tests read, for the keys the server needs.
if (!process.env.DATABASE_URL) {
    process.loadEnvFile(new URL("../../.env.local", import.meta.url));
}
const testUrl = testDatabaseUrl();

// Sessions are signed with this secret both by the server and by signInAs in the test process.
const BETTER_AUTH_SECRET = "e2e-secret";

// Workers inherit this, so getDb() and signInAs in specs use the test database and secret.
process.env.DATABASE_URL = testUrl;
process.env.DATABASE_URL_UNPOOLED = testUrl;
process.env.BETTER_AUTH_SECRET = BETTER_AUTH_SECRET;
process.env.FOUNDRY_TEST_ORIGIN = `http://localhost:${PORT}`;

export default defineConfig({
    testDir: "./e2e",
    globalSetup: "./e2e/global-setup.ts",
    // The specs share one database, so they run one at a time.
    workers: 1,
    retries: 0,
    use: {
        baseURL: `http://localhost:${PORT}`,
    },
    projects: [
        {
            name: "chromium",
            use: { ...devices["Desktop Chrome"] },
        },
    ],
    webServer: {
        // `next start` runs the agent from the repo root's `eve build` output, so build it too.
        command: `(cd ../.. && npx eve build --skip-sandbox-prewarm) && npx next build && npx next start -p ${PORT}`,
        port: PORT,
        reuseExistingServer: !process.env.CI,
        timeout: 180_000,
        env: {
            DATABASE_URL: testUrl,
            DATABASE_URL_UNPOOLED: testUrl,
            FOUNDRY_E2E: "1",
            // eve swaps every model id for its own mock. factoryModel() returns agent/lib/e2e-model.ts
            // instead, so this covers subagents and tools that call a model.
            EVE_MOCK_AUTHORED_MODELS: "1",
            BETTER_AUTH_SECRET,
            DISCORD_INSTALL_URL,
            TELEGRAM_BOT_USERNAME,
            FOUNDRY_SECRETS_KEY: process.env.FOUNDRY_SECRETS_KEY ?? "",
            GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID ?? "",
            GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET ?? "",
        },
    },
});
