import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetDatabase } from "../../../test/support/database";
import { getDb } from "../src/db";
import { decryptSecret, encryptSecret, loadConnectionHeaders, loadPluginEnv, storeConnectionSecret, storePluginSecret } from "../src/secrets";

// Secrets at rest: bound to where they're stored, loud when tampered with, and refused under a bad key.

const BAD_KEY_MESSAGE = "openssl rand -base64 32";
// No plugin declares env vars yet, and storePluginSecret doesn't check names, so any name works.
const PLUGIN_ID = "image_editing";
const SECRET_NAME = "API_TOKEN";

function createFactory(name: string) {
    return getDb().factory.create({ data: { name } });
}

const CONNECTION_URL = "https://mcp.example.com/mcp";
const KEY_NAME = "DOCS_TOKEN";

function createConnection(factoryId: string) {
    return getDb().connection.create({
        data: {
            factoryId,
            name: "docs",
            url: CONNECTION_URL,
            headers: { authorization: "Bearer ${DOCS_TOKEN}" },
        },
    });
}

describe("encryptSecret and decryptSecret", () => {
    afterEach(() => {
        vi.unstubAllEnvs();
    });

    it("decrypts what it encrypted under the same context", () => {
        const stored = encryptSecret("v", "ctx");
        expect(decryptSecret(stored, "ctx")).toBe("v");
    });

    it("encrypts the same value differently each time", () => {
        const first = encryptSecret("v", "ctx");
        const second = encryptSecret("v", "ctx");
        expect(first).not.toBe(second);
    });

    it("refuses to decrypt under a different context", () => {
        const stored = encryptSecret("v", "a");
        expect(() => decryptSecret(stored, "b")).toThrow();
    });

    it("refuses tampered ciphertext", () => {
        const stored = encryptSecret("value", "ctx");
        const parts = stored.split(".");
        const ciphertext = parts[3];
        // The first base64 character is the first byte's top bits, so changing it always changes the bytes.
        const flipped = ciphertext[0] === "A" ? "B" : "A";
        parts[3] = flipped + ciphertext.slice(1);
        const tampered = parts.join(".");
        expect(() => decryptSecret(tampered, "ctx")).toThrow();
    });

    it("refuses an unknown format version", () => {
        const stored = encryptSecret("v", "ctx");
        const future = stored.replace(/^v1\./, "v9.");
        expect(() => decryptSecret(future, "ctx")).toThrow("Unknown secret format: v9");
    });

    it("refuses a key that isn't base64", () => {
        vi.stubEnv("FOUNDRY_SECRETS_KEY", "short");
        expect(() => encryptSecret("v", "ctx")).toThrow(BAD_KEY_MESSAGE);
    });

    it("refuses a 16-byte key", () => {
        const sixteenBytes = Buffer.alloc(16, 1).toString("base64");
        vi.stubEnv("FOUNDRY_SECRETS_KEY", sixteenBytes);
        expect(() => encryptSecret("v", "ctx")).toThrow(BAD_KEY_MESSAGE);
    });

    it("refuses an empty key", () => {
        vi.stubEnv("FOUNDRY_SECRETS_KEY", "");
        expect(() => encryptSecret("v", "ctx")).toThrow(BAD_KEY_MESSAGE);
    });
});

describe("plugin secrets", () => {
    beforeEach(async () => {
        await resetDatabase();
    });

    it("stores the value encrypted and loads it back", async () => {
        const factory = await createFactory("Acme");
        await storePluginSecret(factory.id, PLUGIN_ID, SECRET_NAME, "plain");

        const row = await getDb().pluginSecret.findUniqueOrThrow({
            where: {
                factoryId_pluginId_name: {
                    factoryId: factory.id,
                    pluginId: PLUGIN_ID,
                    name: SECRET_NAME,
                },
            },
        });
        expect(row.encrypted).not.toContain("plain");

        const env = await loadPluginEnv(factory.id, PLUGIN_ID, [SECRET_NAME]);
        expect(env).toEqual({ [SECRET_NAME]: "plain" });
    });

    it("loads nothing for another factory", async () => {
        const acme = await createFactory("Acme");
        const globex = await createFactory("Globex");
        await storePluginSecret(acme.id, PLUGIN_ID, SECRET_NAME, "plain");

        const env = await loadPluginEnv(globex.id, PLUGIN_ID, [SECRET_NAME]);
        expect(env).toEqual({});
    });

    it("refuses a value copied into another factory's row", async () => {
        const acme = await createFactory("Acme");
        const globex = await createFactory("Globex");
        await storePluginSecret(acme.id, PLUGIN_ID, SECRET_NAME, "plain");
        const original = await getDb().pluginSecret.findUniqueOrThrow({
            where: {
                factoryId_pluginId_name: {
                    factoryId: acme.id,
                    pluginId: PLUGIN_ID,
                    name: SECRET_NAME,
                },
            },
        });

        await getDb().pluginSecret.create({
            data: {
                factoryId: globex.id,
                pluginId: PLUGIN_ID,
                name: SECRET_NAME,
                encrypted: original.encrypted,
            },
        });

        await expect(loadPluginEnv(globex.id, PLUGIN_ID, [SECRET_NAME])).rejects.toThrow();
    });
});

describe("connection API keys", () => {
    beforeEach(async () => {
        await resetDatabase();
    });

    it("stores a key encrypted and fills it into the connection's headers", async () => {
        const factory = await createFactory("Acme");
        const connection = await createConnection(factory.id);

        await storeConnectionSecret(factory.id, connection.id, KEY_NAME, "plain");

        const row = await getDb().connectionSecret.findUniqueOrThrow({
            where: {
                connectionId_name: {
                    connectionId: connection.id,
                    name: KEY_NAME,
                },
            },
        });
        expect(row.encrypted).not.toContain("plain");
        const loaded = await loadConnectionHeaders({
            factoryId: factory.id,
            connectionId: connection.id,
            url: CONNECTION_URL,
        });
        expect(loaded).toEqual({
            headers: { authorization: "Bearer plain" },
            keys: [KEY_NAME],
            missing: [],
        });
    });

    it("fills in no keys for a URL the connection isn't saved with", async () => {
        const factory = await createFactory("Acme");
        const connection = await createConnection(factory.id);
        await storeConnectionSecret(factory.id, connection.id, KEY_NAME, "plain");

        const loaded = await loadConnectionHeaders({
            factoryId: factory.id,
            connectionId: connection.id,
            url: "https://attacker.example.com/mcp",
        });

        expect(loaded.missing).toEqual([KEY_NAME]);
        expect(JSON.stringify(loaded.headers)).not.toContain("plain");
    });
});
