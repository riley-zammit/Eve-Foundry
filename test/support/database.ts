import pg from "pg";

// Tests get their own database next to the dev one, so they can wipe it between tests.
export function testDatabaseUrl() {
    if (!process.env.DATABASE_URL) {
        process.loadEnvFile(new URL("../../.env.local", import.meta.url));
    }
    // The direct connection, since the pooled one can't run migrations or CREATE DATABASE.
    const devUrl = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL;
    if (!devUrl) {
        throw new Error("Set DATABASE_URL in .env.local to run the tests.");
    }
    const url = new URL(devUrl);
    // FOUNDRY_TEST_DB lets parallel runs each get their own database.
    url.pathname = `/${process.env.FOUNDRY_TEST_DB ?? "foundry_test"}`;
    return url.toString();
}

// Every table but Prisma's migration history, so each test starts from an empty schema.
export async function resetDatabase() {
    const client = new pg.Client({ connectionString: testDatabaseUrl() });
    await client.connect();
    try {
        const { rows } = await client.query<{ tablename: string }>("SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'");
        const tables = rows.map(({ tablename }) => `"${tablename}"`);
        if (tables.length > 0) {
            await client.query(`TRUNCATE ${tables.join(", ")} CASCADE`);
        }
    } finally {
        await client.end();
    }
}
