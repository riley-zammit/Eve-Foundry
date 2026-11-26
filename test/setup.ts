import { testDatabaseUrl } from "./database";

// Runs before each test file's imports, so getDb() connects to the test database.
const testUrl = testDatabaseUrl();
process.env.DATABASE_URL = testUrl;
process.env.DATABASE_URL_UNPOOLED = testUrl;
