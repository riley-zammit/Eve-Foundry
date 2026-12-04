import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { resetDatabase } from "../../../../test/support/database";
import { AUTH_METADATA_URL, AUTHORIZATION_ENDPOINT, fakeServer, ISSUER, MCP_URL } from "../../../../test/support/oauth-server";
import { getDb } from "../../src/db";
import { startSignIn } from "../../src/auth/index";

// The MCP server and its authorization server are third parties, so MSW plays them
// (test/support/oauth-server.ts). Foundry's discovery and registration run for real against it.

const ORIGIN = "https://foundry.example";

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

beforeEach(async () => {
    await resetDatabase();
    const db = getDb();
    const factory = await db.factory.create({ data: { name: "Sales" } });
    const connection = await db.connection.create({
        data: {
            factoryId: factory.id,
            name: "crm",
            url: MCP_URL,
        },
    });
    factoryId = factory.id;
    connectionId = connection.id;
});

describe("startSignIn", () => {
    it("discovers the server and sends the browser to its consent page with PKCE", async () => {
        const { url, state } = await startSignIn({ factoryId, connectionId, origin: ORIGIN });

        const consent = new URL(url);
        expect(consent.origin).toBe(ISSUER);
        expect(`${consent.origin}${consent.pathname}`).toBe(AUTHORIZATION_ENDPOINT);
        expect(consent.searchParams.get("client_id")).toBe("client-1");
        expect(consent.searchParams.get("code_challenge")).toMatch(/^[\w-]{43}$/);
        expect(consent.searchParams.get("code_challenge_method")).toBe("S256");
        expect(consent.searchParams.get("state")).toBe(state);
        expect(consent.searchParams.get("redirect_uri")).toBe(`${ORIGIN}/oauth/callback`);
        expect(consent.searchParams.get("resource")).toBe(MCP_URL);
        expect(fake.hits.mcp).toBe(1);
        expect(fake.hits.resourceMetadata).toBe(1);
        expect(fake.hits.authMetadata).toBe(1);
    });

    it("registers once and reuses the registered client", async () => {
        await startSignIn({ factoryId, connectionId, origin: ORIGIN });
        await startSignIn({ factoryId, connectionId, origin: ORIGIN });

        expect(fake.hits.register).toBe(1);
        const clients = await getDb().registeredClient.findMany();
        expect(clients).toHaveLength(1);
        expect(clients[0]).toMatchObject({
            issuer: ISSUER,
            redirectUri: `${ORIGIN}/oauth/callback`,
            clientId: "client-1",
            authMethod: "client_secret_basic",
        });
        expect(clients[0].encryptedSecret).not.toContain("secret-1");
    });

    it("doesn't follow a redirect from the metadata endpoint", async () => {
        let redirectTargetHits = 0;
        fake.server.use(
            http.get(AUTH_METADATA_URL, () => {
                return new HttpResponse(null, {
                    status: 302,
                    headers: { location: "https://elsewhere.example.test/metadata" },
                });
            }),
            http.get("https://elsewhere.example.test/metadata", () => {
                redirectTargetHits += 1;
                return HttpResponse.json({});
            }),
            http.get(`${ISSUER}/.well-known/openid-configuration`, () => {
                return new HttpResponse(null, { status: 404 });
            }),
        );

        await expect(startSignIn({ factoryId, connectionId, origin: ORIGIN })).rejects.toThrow("This server doesn't say how to sign in to it.");

        expect(redirectTargetHits).toBe(0);
        expect(fake.hits.register).toBe(0);
        expect(await getDb().registeredClient.count()).toBe(0);
    });
});
