import { execFileSync } from "node:child_process";
import pg from "pg";
import { testDatabaseUrl } from "./database";

// Creates the test database once per run and brings it up to the latest migration.
export async function setup() {
    const testUrl = testDatabaseUrl();
    const adminUrl = new URL(testUrl);
    const databaseName = adminUrl.pathname.slice(1);
    adminUrl.pathname = "/postgres";
    const client = new pg.Client({ connectionString: adminUrl.toString() });
    await client.connect();
    try {
        const { rowCount } = await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [databaseName]);
        if (rowCount === 0) {
            await client.query(`CREATE DATABASE "${databaseName}"`);
        }
    } finally {
        await client.end();
    }
    execFileSync("npx", ["prisma", "migrate", "deploy"], {
        cwd: new URL("../../packages/factory", import.meta.url),
        env: {
            ...process.env,
            DATABASE_URL: testUrl,
            DATABASE_URL_UNPOOLED: testUrl,
        },
        stdio: "ignore",
    });
}
