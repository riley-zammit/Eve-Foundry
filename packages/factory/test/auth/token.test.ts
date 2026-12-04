import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { resetDatabase } from "../../../../test/support/database";
import { fakeServer, MCP_URL, REVOKED_REFRESH_TOKEN } from "../../../../test/support/oauth-server";
import { seedFactory } from "../../../../test/support/seed";
import { getDb } from "../../src/db";
import { decryptSecret, encryptSecret } from "../../src/secrets";
import { connectionToken, NotSignedInError, signOut } from "../../src/auth/index";
import type { OAuthTokens } from "../../src/auth/oauth";

// connectionToken against a real database, with MSW playing the MCP server's token endpoint
// (test/support/oauth-server.ts). A token only goes to the URL it was issued for, a refresh happens once
// however many turns ask at the same time, and a revoked grant stops asking the server.

const OWNER_ID = "owner";
const OTHER_URL = "https://other.example.test/mcp";

const fake = fakeServer();

beforeAll(() => {
    fake.server.listen({ onUnhandledFrame: "error" });
});

afterEach(() => {
    fake.server.resetHandlers();
    fake.reset();
});

afterAll(() => {
    fake.server.close();
});

let factoryId: string;
let connectionId: string;
let otherFactoryId: string;
let otherConnectionId: string;

beforeEach(async () => {
    await resetDatabase();
    await getDb().user.create({
        data: {
            id: OWNER_ID,
            name: "Ada",
            email: "ada@example.com",
        },
    });
    const acme = await seedFactory({
        name: "Acme",
        ownerId: OWNER_ID,
        connections: [{ name: "crm", url: MCP_URL, signedIn: true }],
    });
    const globex = await seedFactory({
        name: "Globex",
        ownerId: OWNER_ID,
        connections: [{ name: "crm", url: MCP_URL, signedIn: true }],
    });
    factoryId = acme.id;
    connectionId = acme.connections.crm;
    otherFactoryId = globex.id;
    otherConnectionId = globex.connections.crm;
});

function tokensContext(credentialFactoryId: string, credentialConnectionId: string) {
    return `connection-credential:${credentialFactoryId}:${credentialConnectionId}`;
}

async function storedCredential() {
    return getDb().connectionCredential.findUniqueOrThrow({ where: { connectionId } });
}

async function storedTokens(): Promise<OAuthTokens> {
    const credential = await storedCredential();
    if (!credential.encrypted) {
        throw new Error("The seeded credential has no tokens.");
    }
    const plaintext = decryptSecret(credential.encrypted, tokensContext(factoryId, connectionId));
    return JSON.parse(plaintext);
}

// Rewrites the seeded credential's expiry and, when given, its refresh token.
async function updateCredential(fields: { expiresAt: Date | null; refreshToken?: string }) {
    const tokens = await storedTokens();
    if (fields.refreshToken !== undefined) {
        tokens.refreshToken = fields.refreshToken;
    }
    const encrypted = encryptSecret(JSON.stringify(tokens), tokensContext(factoryId, connectionId));
    await getDb().connectionCredential.update({
        where: { connectionId },
        data: {
            encrypted,
            expiresAt: fields.expiresAt,
        },
    });
}

function expired() {
    return new Date(Date.now() - 60 * 60 * 1000);
}

function tokenFor(url = MCP_URL) {
    return connectionToken({ factoryId, connectionId, url });
}

describe("connectionToken", () => {
    it("returns a fresh access token without asking the server", async () => {
        const result = await tokenFor();

        expect(result.token).toBe("seeded-access-token");
        expect(fake.hits.token).toBe(0);
    });

    it("refuses a URL other than the one the connection signed in to", async () => {
        await expect(tokenFor(OTHER_URL)).rejects.toBeInstanceOf(NotSignedInError);

        expect(fake.hits.token).toBe(0);
    });

    it("refuses another factory's id with this connection's id", async () => {
        const otherFactoryRequest = connectionToken({ factoryId: otherFactoryId, connectionId, url: MCP_URL });

        await expect(otherFactoryRequest).rejects.toBeInstanceOf(NotSignedInError);
        expect(fake.hits.token).toBe(0);
    });

    it("refreshes an expired token and stores the rotated refresh token", async () => {
        await updateCredential({ expiresAt: expired() });

        const result = await tokenFor();

        expect(result.token).toBe("at-1");
        expect(fake.hits.token).toBe(1);
        const tokens = await storedTokens();
        expect(tokens.accessToken).toBe("at-1");
        expect(tokens.refreshToken).toBe("rt-1");
        const credential = await storedCredential();
        expect(credential.expiresAt?.getTime()).toBeGreaterThan(Date.now());
    });

    it("keeps the refresh token when the server doesn't rotate it", async () => {
        fake.options.rotate = false;
        await updateCredential({ expiresAt: expired() });

        const result = await tokenFor();

        expect(result.token).toBe("at-1");
        expect(fake.hits.token).toBe(1);
        const tokens = await storedTokens();
        expect(tokens.refreshToken).toBe("seeded-refresh-token");
    });

    // PrismaPg's pool holds up to 10 connections, so the three transactions run at once and
    // the row lock is what serialises them.
    it("refreshes once when several turns ask for an expired token at the same time", async () => {
        await updateCredential({ expiresAt: expired() });

        const results = await Promise.all([tokenFor(), tokenFor(), tokenFor()]);

        const tokens = results.map((result) => result.token);
        expect(tokens).toEqual(["at-1", "at-1", "at-1"]);
        expect(fake.hits.token).toBe(1);
        const stored = await storedTokens();
        expect(stored.refreshToken).toBe("rt-1");
    });

    it("marks the connection for reconnecting when the server revokes the grant, and stops asking", async () => {
        await updateCredential({ expiresAt: expired(), refreshToken: REVOKED_REFRESH_TOKEN });

        await expect(tokenFor()).rejects.toBeInstanceOf(NotSignedInError);

        expect(fake.hits.token).toBe(1);
        const credential = await storedCredential();
        expect(credential.needsReconnect).toBe(true);

        await expect(tokenFor()).rejects.toBeInstanceOf(NotSignedInError);

        expect(fake.hits.token).toBe(1);
    });

    it("fails to decrypt tokens copied from another connection's credential", async () => {
        const acmeCredential = await storedCredential();
        await getDb().connectionCredential.update({
            where: { connectionId: otherConnectionId },
            data: { encrypted: acmeCredential.encrypted },
        });

        const copiedRequest = connectionToken({ factoryId: otherFactoryId, connectionId: otherConnectionId, url: MCP_URL });

        await expect(copiedRequest).rejects.toThrow(/unable to authenticate data/);
        expect(fake.hits.token).toBe(0);
    });
});

describe("signOut", () => {
    it("deletes the credential, so the connection has no token", async () => {
        await signOut(factoryId, connectionId);

        const count = await getDb().connectionCredential.count({ where: { connectionId } });
        expect(count).toBe(0);
        await expect(tokenFor()).rejects.toBeInstanceOf(NotSignedInError);
    });
});
